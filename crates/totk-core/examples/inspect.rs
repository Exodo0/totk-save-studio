//! Read-only save inspector, useful for diagnostics and verifying metadata.
fn main() {
    let path = std::env::args_os().nth(1).expect("Usage: inspect PATH");
    match totk_core::scan(std::path::Path::new(&path)) {
        Ok(result) => println!("{}", serde_json::to_string(&result).unwrap()),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1)
        }
    }
}
