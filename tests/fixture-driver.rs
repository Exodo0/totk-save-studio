//! JSON driver used exclusively by UI tests with disposable fixture directories.
use serde_json::{json, Value};
use std::{io::Read, path::Path};
fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Value = serde_json::from_str(&input).unwrap();
    let path = Path::new(v["path"].as_str().unwrap_or(""));
    let data = Path::new(v["data"].as_str().unwrap_or(""));
    let result: Result<Value, totk_core::Error> = (|| match v["command"].as_str().unwrap() {
        "settings-load" => {
            let settings = totk_core::settings::Settings::load(data)?;
            let mut value = serde_json::to_value(&settings).unwrap();
            value["resolved_backup_root"] = json!(settings.backups(data));
            Ok(value)
        }
        "settings-update" => {
            let settings = serde_json::from_value(v["settings"].clone()).unwrap();
            let settings = totk_core::settings::update(data, settings)?;
            let mut value = serde_json::to_value(&settings).unwrap();
            value["resolved_backup_root"] = json!(settings.backups(data));
            Ok(value)
        }
        "scan" => Ok(serde_json::to_value(totk_core::scan(path)?).unwrap()),
        "open" => {
            let bytes = totk_core::read_progress(path)?;
            Ok(json!({"bytes":bytes,"fingerprint":totk_core::fingerprint(&bytes)}))
        }
        "save" => {
            let bytes: Vec<u8> = serde_json::from_value(v["bytes"].clone()).unwrap();
            Ok(serde_json::to_value(totk_core::save(
                data,
                path,
                v["expected"].as_str().unwrap(),
                &bytes,
            )?)
            .unwrap())
        }
        "list" => Ok(serde_json::to_value(totk_core::list_backups(data, path)?).unwrap()),
        "restore" => Ok(serde_json::to_value(totk_core::restore(
            data,
            path,
            v["id"].as_str().unwrap(),
            v["expected"].as_str().unwrap(),
        )?)
        .unwrap()),
        _ => panic!("unknown command"),
    })();
    match result {
        Ok(value) => println!("{value}"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1)
        }
    }
}
