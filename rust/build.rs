fn main() {
    println!("cargo:rerun-if-changed=../aura.ico");
    if std::env::var("CARGO_CFG_WINDOWS").is_ok() {
        let mut r = winresource::WindowsResource::new();
        r.set_icon("../aura.ico").set("ProductName", "Nightloop").set("FileDescription", "Nightloop").set("OriginalFilename", "Nightloop.exe");
        r.compile().expect("ressources de l'exe");
    }
}
