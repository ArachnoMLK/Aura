package com.aura.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Date;

/** Écran du réveil, par-dessus l'écran verrouillé. Volontairement sans page web : il s'affiche tout de suite. */
public class AlarmActivity extends Activity {
    static AlarmActivity inst;
    private final Handler h = new Handler(Looper.getMainLooper());
    private TextView time, song;

    static String clock(Context c) { return android.text.format.DateFormat.getTimeFormat(c).format(new Date()); }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(String s, float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(size); t.setTextColor(color); t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        return t;
    }

    private TextView button(String s, boolean solid, final String action) {
        TextView b = text(s, 18, solid ? Color.BLACK : Color.WHITE, true);
        GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(34)); g.setColor(solid ? Color.WHITE : 0x33FFFFFF);
        b.setBackground(g); b.setClickable(true); b.setFocusable(true);
        b.setOnClickListener(new View.OnClickListener() { public void onClick(View v) {
            if (AlarmService.inst != null) startService(new Intent(AlarmActivity.this, AlarmService.class).setAction(action));
            if ("open".equals(action)) startActivity(new Intent(AlarmActivity.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finishAndRemoveTask();
        } });
        return b;
    }

    @Override protected void onCreate(Bundle s) {
        super.onCreate(s);
        if (AlarmService.inst == null) { finishAndRemoveTask(); return; }
        inst = this;
        setShowWhenLocked(true); setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL); l.setGravity(Gravity.CENTER); l.setPadding(dp(28), dp(40), dp(28), dp(40));
        GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xFF5B3FC0, 0xFF251A4D, 0xFF060608});
        l.setBackground(bg);
        time = text(clock(this), 84, Color.WHITE, true); time.setMaxLines(1);
        song = text("", 18, 0xDDFFFFFF, false); song.setMaxLines(3);
        l.addView(time);
        l.addView(text(Lang.t(this, "Bonjour ☀️", "Good morning ☀️"), 24, Color.WHITE, false));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2); p.setMargins(0, dp(14), 0, dp(56)); l.addView(song, p);
        int sn = AlarmService.inst.snoozeMin();
        String[][] b = {{Lang.t(this, "Encore " + sn + " min", sn + " more min"), "", "snooze"}, {Lang.t(this, "Je suis réveillé", "I’m awake"), "1", "stop"}, {Lang.t(this, "Continuer dans Nightloop", "Keep listening in Nightloop"), "", "open"}};
        for (String[] x : b) {
            LinearLayout.LayoutParams q = new LinearLayout.LayoutParams(-1, dp(68)); q.setMargins(0, 0, 0, dp(14));
            l.addView(button(x[0], !x[1].isEmpty(), x[2]), q);
        }
        setContentView(l);
        refresh();
        h.post(new Runnable() { public void run() { if (inst != AlarmActivity.this) return; if (AlarmService.inst == null) { finishAndRemoveTask(); return; } time.setText(clock(AlarmActivity.this)); h.postDelayed(this, 1000); } });
    }

    void refresh() { if (AlarmService.inst != null && song != null) song.setText((AlarmService.track == null ? "" : "♫ ") + AlarmService.inst.label()); }

    @Override public void onBackPressed() { }                     // on choisit un bouton : pas d'arrêt par accident

    @Override protected void onDestroy() { if (inst == this) inst = null; h.removeCallbacksAndMessages(null); super.onDestroy(); }
}
