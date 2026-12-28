import com.aura.app.*;
import java.io.*;
import java.nio.file.*;

/** Le « serveur » de l'appli Android, lancé sur le PC avec un faux téléphone (dossiers temporaires). Voir perso_java.py. */
public class PersoTest {
    public static void main(String[] a) throws Exception {
        final File root = new File(a[0]);
        Platform pf = new Platform() {
            File d(String n) { File f = new File(root, n); f.mkdirs(); return f; }
            public File dataDir() { return d("data"); }
            public InputStream openAsset(String p) throws IOException { throw new FileNotFoundException(p); }
            public String saveAudio(String name, String t, String ar, String mime, InputStream in, long len, Progress p) throws IOException {
                File f = new File(d("musique"), System.nanoTime() + "-" + name); Files.copy(in, f.toPath()); in.close(); return f.getAbsolutePath();
            }
            public File extractAudio(File src, double[] dur) throws IOException {       // sur le vrai téléphone : MediaExtractor
                File o = new File(src.getPath() + ".m4a");
                try { if (new ProcessBuilder("ffmpeg", "-y", "-v", "error", "-i", src.getPath(), "-vn", "-c:a", "copy", o.getPath()).inheritIO().start().waitFor() != 0) throw new IOException("muet"); } catch (InterruptedException e) { throw new IOException(e); }
                dur[0] = 12; return o;
            }
            public InputStream openSaved(String r) throws IOException { return new FileInputStream(r); }
            public long savedSize(String r) { File f = new File(r); return f.isFile() ? f.length() : -1; }
            public void deleteSaved(String r) { new File(r).delete(); }
            public String deviceName() { return "Essai"; }
            public int versionCode() { return 0; }
            public File cacheDir() { return d("cache"); }
            public void installApk(File f) {}
            public void downloads(boolean x, int y, int z, String l) {}
            public File usbDir() { return null; }
            public boolean unmetered() { return true; }
            public void log(String m) { System.out.println("tel: " + m); }
            public void multicast(boolean on) {}
        };
        new Http(new Api(pf)).start(Integer.parseInt(a[1]));
        Thread.sleep(600000);
    }
}
