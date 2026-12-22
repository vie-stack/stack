const COMMANDS: &[&str] = &["state", "stage", "commit", "discard", "apply", "ready"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).build();
}
