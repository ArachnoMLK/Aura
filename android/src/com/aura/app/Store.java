package com.aura.app;

import com.grack.nanojson.JsonObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;

/** Petits fichiers JSON persistants (bibliothèque locale, liaison au PC, téléchargements). */
public final class Store {
    private final File dir;

    public Store(File dir) {
        this.dir = dir;
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
    }

    public synchronized JsonObject load(String name) {
        File f = new File(dir, name + ".json");
        if (!f.exists()) return new JsonObject();
        try (FileInputStream in = new FileInputStream(f)) {
            return J.parse(new String(Net.readAll(in), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JsonObject();
        }
    }

    public synchronized void save(String name, JsonObject o) {
        File tmp = new File(dir, name + ".json.tmp"), f = new File(dir, name + ".json");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(J.str(o).getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return;
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
        //noinspection ResultOfMethodCallIgnored
        tmp.renameTo(f);
    }
}
