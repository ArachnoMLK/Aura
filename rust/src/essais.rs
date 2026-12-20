//! Vérifications rapides (cargo test) : qui a le droit de quoi, numéros de version, liens, synchro du journal d'écoutes.
use crate::http::{Body, Req};
use crate::outils::*;
use crate::{etat, routes, services};
use serde_json::{Value, json};

fn ask(ip: &str, method: &str, url: &str, headers: &[(&str, &str)], body: Value) -> (u16, String) {
    let (path, qs) = url.split_once('?').unwrap_or((url, ""));
    let mut h = axum::http::HeaderMap::new();
    h.insert("host", if ip == "127.0.0.1" { "127.0.0.1:5199" } else { "192.168.1.10:5199" }.parse().unwrap());
    for (k, v) in headers { h.insert(axum::http::HeaderName::from_bytes(k.as_bytes()).unwrap(), v.parse().unwrap()); }
    let r = routes::route(&Req { method: method.into(), path: path.into(), query: qs.split('&').filter_map(|x| x.split_once('=')).map(|(a, b)| (a.into(), b.into())).collect(), headers: h, body: body.to_string().into_bytes().into(), ip: ip.parse().unwrap() });
    (r.status, match r.body { Body::Bytes(b) => String::from_utf8_lossy(&b).into_owned(), _ => String::new() })
}

#[test]
fn tout() {
    let d = std::env::temp_dir().join(format!("nightloop-essai-{}", hex(4)));
    std::fs::create_dir_all(d.join("data")).unwrap();
    unsafe { std::env::set_var("NIGHTLOOP_DIR", &d) }
    let get = |ip: &str, url: &str, h: &[(&str, &str)]| ask(ip, "GET", url, h, json!({})).0;
    let tel = "192.168.1.50";
    // un appareil inconnu du réseau n'a accès à rien
    for u in ["/", "/api/library", "/api/me", "/api/pair", "/api/stream/dQw4w9WgXcQ", "/static/app.js", "/api/backups", "/api/errlog", "/tv/faux/art"] { assert_eq!(get(tel, u, &[]), 401, "{u}"); }
    assert_eq!(get(tel, "/pair/faux", &[]), 401);
    // un site ouvert sur ce PC, qui se ferait passer pour lui, non plus
    assert_eq!(get("127.0.0.1", "/api/library", &[("host", "site-piege.com:5173")]), 401);
    assert_eq!(ask("127.0.0.1", "POST", "/api/quit", &[("origin", "https://site-piege.com")], json!({})).0, 403);
    // appairé : sa musique oui, les réglages de ce PC non
    let t = etat::core().token().to_string();
    let k = format!("aura_token={t}; aura_dev=tel1");
    let ok: &[(&str, &str)] = &[("cookie", &k)];
    assert_eq!(get(tel, "/api/me", ok), 200);
    assert_eq!(get(tel, "/api/library", ok), 409);                         // pas encore de profil choisi
    assert_eq!(ask(tel, "POST", "/api/profiles/p1/join", ok, json!({})).0, 200);
    assert_eq!(get(tel, "/api/library", ok), 200);
    for u in ["/api/pair", "/api/backups", "/api/errlog", "/api/device", "/api/memoire", "/api/update"] { assert_eq!(get(tel, u, ok), 403, "{u}"); }
    for u in ["/api/quit", "/api/pair/reset", "/api/hotkeys", "/api/open-downloads", "/api/update/install", "/api/backups/restore"] { assert_eq!(ask(tel, "POST", u, ok, json!({})).0, 403, "{u}"); }
    assert_eq!(get(tel, "/api/me", &[("x-aura-token", &t)]), 200);
    // invité d'une Jam : la Jam et le catalogue, rien d'autre
    assert_eq!(ask("127.0.0.1", "POST", "/api/jam/start", &[("cookie", "aura_dev=pc1")], json!({ "device": "pc1" })).0, 200);
    let code = etat::core().jam.s("code").to_string();
    let g = format!("aura_jam={code}");
    let inv: &[(&str, &str)] = &[("cookie", &g)];
    assert_eq!(get(tel, "/api/jam", inv), 200);
    assert!(!ask(tel, "GET", "/api/jam", inv, json!({})).1.contains(&t));
    for u in ["/api/library", "/api/me", "/api/pair"] { assert_eq!(get(tel, u, inv), 401, "{u}"); }
    assert_eq!(ask(tel, "POST", "/api/jam/stop", inv, json!({})).0, 403);
    assert_eq!(get("127.0.0.1", &format!("/api/library?jk={code}"), &[]), 401);             // clé d'invité : même depuis ce PC, rien de plus
    for i in 0..8 { assert_eq!(ask(tel, "POST", "/api/jam/enter", &[], json!({ "code": "ZZZZZZ" })).0, if i < 6 { 403 } else { 429 }); }
    // versions et liens
    assert_eq!([services::vname(53), services::vname(59), services::vname(60), services::vname(71)], ["1.53", "1.59", "2.0", "2.11"]);
    assert_eq!(services::parse_link("aura://s/dQw4w9WgXcQ").unwrap().1["id"], "dQw4w9WgXcQ");
    assert!(services::parse_link("aura://jam/192.168.1.5:5173/ABC234").is_some() && services::parse_link("aura://jam/pirate.com/ABC234").is_none());
    // journal d'écoutes : rien de perdu, rien de compté deux fois, « tout effacer » respecté
    let ev = |a: &str, t: i64| json!({ "i": format!("{a}.{t}"), "k": "p", "t": t });
    let (r, n) = services::taste("z", &json!({ "cur": 0, "ev": [ev("a", 1), ev("a", 2), ev("a", 2)] }));
    assert_eq!((n, r["cur"].as_i64()), (2, Some(2)));
    let (r, n) = services::taste("z", &json!({ "cur": 0, "epoch": r["epoch"], "ev": [ev("a", 2), ev("b", 3)] }));
    assert_eq!((n, r.list("ev").len()), (1, 3));
    let (r2, _) = services::taste("z", &json!({ "cur": r["cur"], "epoch": r["epoch"], "ev": [{ "i": "x.9", "k": "x", "t": 2 }] }));
    assert!(r2["epoch"] != r["epoch"] && r2.list("ev").len() == 2);
    assert_eq!(services::taste("z", &json!({ "cur": 0, "ev": [ev("c", 1)] })).1, 0);
    // sauvegarde puis restauration
    etat::core().lib_set("p1", "liked", json!([{ "id": "dQw4w9WgXcQ" }]), 1.);
    let n = services::backup("").unwrap();
    etat::core().lib_set("p1", "liked", json!([]), 2.);
    assert!(services::restore(&n).unwrap() >= 1);
    assert_eq!(load(&d.join("data/lib/p1.json"), json!({}))["data"].list("liked").len(), 1);
    let _ = std::fs::remove_dir_all(d);
}
