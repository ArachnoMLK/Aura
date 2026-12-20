// Aura.exe : lance Aura sans fenêtre noire et met une icône près de l'horloge.
// Compilé sur place par outils\creer-exe.ps1 avec le compilateur fourni par Windows (C# 5).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Nightloop")]
[assembly: AssemblyProduct("Nightloop")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Aura
{
    const string Url = "http://127.0.0.1:5173";
    static readonly string Dir = AppDomain.CurrentDomain.BaseDirectory;
    static NotifyIcon tray;
    static ToolStripMenuItem now, play, hide;
    static Control ui;                       // pour revenir sur le fil de l'interface
    static int busy, lost;

    // ---------------------------------------------------------------- fenêtres Windows
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);

    /// Fenêtre d'Aura (Edge ou Chrome en mode appli : le titre est celui de la page, sans nom de navigateur).
    static IntPtr FindAura()
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            var c = new StringBuilder(64); GetClassName(h, c, 64);
            if (c.ToString() != "Chrome_WidgetWin_1") return true;
            var t = new StringBuilder(512); GetWindowText(h, t, 512);
            string s = t.ToString();
            if (s != "Nightloop" && s != "Aura" && !s.EndsWith("— Nightloop") && !s.EndsWith("— Aura") && !s.StartsWith("Nightloop —")) return true;
            found = h; return false;
        }, IntPtr.Zero);
        return found;
    }

    static void OpenWindow()
    {
        IntPtr h = FindAura();
        if (h != IntPtr.Zero)
        {
            ShowWindow(h, IsWindowVisible(h) && !IsIconic(h) ? 5 : 9);
            SetForegroundWindow(h);
            return;
        }
        foreach (string b in new[] { "msedge", "chrome" })
        {
            try
            {
                Process.Start(new ProcessStartInfo(b, "--app=" + Url + " --window-size=1440,900 --autoplay-policy=no-user-gesture-required") { UseShellExecute = true });
                return;
            }
            catch { }
        }
        try { Process.Start(Url); } catch { }
    }

    // ---------------------------------------------------------------- serveur
    static string Http(string method, string path, int ms)
    {
        var r = (HttpWebRequest)WebRequest.Create(Url + path);
        r.Method = method; r.Timeout = ms; r.ReadWriteTimeout = ms; r.Proxy = null; r.KeepAlive = false;
        if (method == "POST") r.ContentLength = 0;
        using (var a = r.GetResponse())
        using (var s = new StreamReader(a.GetResponseStream(), Encoding.UTF8)) return s.ReadToEnd();
    }

    static bool Alive()
    {
        try { Http("GET", "/api/app/latest", 1500); return true; }
        catch (WebException e) { return e.Response != null; }
        catch { return false; }
    }

    static bool Works(string py)
    {
        try
        {
            // le faux « python » de Windows (sans Python installé) ne renvoie pas 0
            var i = new ProcessStartInfo(py, "-c \"import sys; sys.exit(sys.version_info < (3, 9))\"") { UseShellExecute = false, CreateNoWindow = true };
            using (var p = Process.Start(i)) return p.WaitForExit(15000) && p.ExitCode == 0;
        }
        catch { return false; }
    }

    static string FindPython()
    {
        string f = Path.Combine(Dir, "python.txt");
        if (File.Exists(f))
        {
            string p = File.ReadAllText(f).Trim();
            if (p != "" && Works(p)) return p;
        }
        return Works("python") ? "python" : null;
    }

    static void Hidden(string py, string args)
    {
        // /s + guillemets autour de toute la commande : les chemins avec des espaces passent
        var i = new ProcessStartInfo("cmd.exe", "/s /c \"\"" + py + "\" " + args + "\"") { WorkingDirectory = Dir, UseShellExecute = false, CreateNoWindow = true };
        i.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";
        i.EnvironmentVariables["AURA_NO_BROWSER"] = "1";
        Process.Start(i);
    }

    /// Propose l'installation (Python ou modules manquants). L'installateur relance Aura à la fin.
    static void ProposeInstall(string why)
    {
        string ps = Path.Combine(Dir, "outils", "installer-pc.ps1");
        if (MessageBox.Show(why, "Nightloop", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes)
            Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + ps + "\"") { UseShellExecute = true });
    }

    static bool EnsureServer()
    {
        if (Alive()) return true;
        string py = FindPython();
        if (py == null)
        {
            ProposeInstall("Nightloop a besoin de Python (gratuit), et il n'est pas installé sur ce PC.\n\nL'installer maintenant ?");
            return false;
        }
        Directory.CreateDirectory(Path.Combine(Dir, "data"));
        Hidden(py, "server.py > \"data\\server.log\" 2>&1");
        for (int i = 0; i < 90; i++)
        {
            Thread.Sleep(500);
            if (!Alive()) continue;
            Hidden(py, "-m pip install -q -U yt-dlp ytmusicapi > nul 2>&1");     // prêt pour la prochaine fois
            return true;
        }
        ProposeInstall("Nightloop n'a pas réussi à démarrer (détails dans data\\server.log).\n\nRelancer l'installation pour réparer ?");
        return false;
    }

    // ---------------------------------------------------------------- icône près de l'horloge
    static void Later(Action a) { ThreadPool.QueueUserWorkItem(delegate { try { a(); } catch { } }); }

    static void Cmd(string c) { Later(delegate { Http("POST", "/api/tray?cmd=" + c, 3000); Thread.Sleep(400); Refresh(); }); }

    static void Refresh()
    {
        if (Interlocked.Exchange(ref busy, 1) == 1) return;
        try
        {
            string[] l = null;
            try { l = Http("GET", "/api/tray", 2500).Split('\n'); lost = 0; }
            catch (WebException e) { lost = e.Response != null ? 0 : lost + 1; }
            if (lost > 15) { ui.BeginInvoke((Action)Application.Exit); return; }      // Aura a été arrêté autrement
            bool has = l != null && l.Length > 2 && l[0] != "";
            string t = has ? l[0] + " · " + l[1] : "Nightloop";
            bool playing = has && l[2].Trim() == "play";
            ui.BeginInvoke((Action)delegate
            {
                tray.Text = t.Length > 62 ? t.Substring(0, 61) + "…" : t;
                now.Text = t.Replace("&", "&&"); now.Visible = has;
                play.Text = playing ? "Pause" : "Lecture";
            });
        }
        finally { busy = 0; }
    }

    static void Quit()
    {
        try { Http("POST", "/api/quit", 2000); } catch { }
        IntPtr h = FindAura();
        if (h != IntPtr.Zero) PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);       // ferme la fenêtre
        Application.Exit();
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--check") return 0;        // « est-ce que Windows accepte de me lancer ? »
        bool first;
        using (var mutex = new Mutex(true, "Aura-icone", out first))
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, "Aura-ouvrir"))
        {
            if (!first) { wake.Set(); return 0; }                     // déjà lancé : on montre juste la fenêtre
            Application.EnableVisualStyles();
            if (!EnsureServer()) return 1;
            ui = new Control(); ui.CreateControl(); IntPtr force = ui.Handle;

            var menu = new ContextMenuStrip();
            now = new ToolStripMenuItem("Nightloop") { Enabled = false, Visible = false };
            play = new ToolStripMenuItem("Lecture", null, delegate { Cmd("toggle"); });
            hide = new ToolStripMenuItem("Masquer la fenêtre (la musique continue)", null, delegate { IntPtr h = FindAura(); if (h != IntPtr.Zero) ShowWindow(h, 0); });
            var open = new ToolStripMenuItem("Ouvrir Nightloop", null, delegate { OpenWindow(); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            menu.Items.AddRange(new ToolStripItem[] { open, new ToolStripSeparator(), now, play,
                new ToolStripMenuItem("Suivant", null, delegate { Cmd("next"); }), new ToolStripMenuItem("Précédent", null, delegate { Cmd("prev"); }),
                new ToolStripSeparator(), hide, new ToolStripMenuItem("Quitter Nightloop", null, delegate { Quit(); }) });
            menu.Opening += delegate { IntPtr h = FindAura(); hide.Enabled = h != IntPtr.Zero && IsWindowVisible(h); Later(Refresh); };

            string ico = Path.Combine(Dir, "aura.ico");
            tray = new NotifyIcon
            {
                Icon = File.Exists(ico) ? new Icon(ico, SystemInformation.SmallIconSize) : Icon.ExtractAssociatedIcon(Application.ExecutablePath),
                Text = "Nightloop", ContextMenuStrip = menu, Visible = true
            };
            tray.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) OpenWindow(); };

            var timer = new System.Windows.Forms.Timer { Interval = 3000 };
            timer.Tick += delegate { Later(Refresh); };
            timer.Start();
            var w = new Thread(delegate() { while (true) { wake.WaitOne(); ui.BeginInvoke((Action)OpenWindow); } }) { IsBackground = true };
            w.Start();

            if (Array.IndexOf(args, "--fond") < 0) OpenWindow();
            Later(Refresh);
            Application.Run();
            tray.Visible = false; tray.Dispose();
            GC.KeepAlive(mutex); GC.KeepAlive(force);
        }
        return 0;
    }
}
