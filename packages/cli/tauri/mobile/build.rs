// The commands the page may call; the Kotlin and Swift classes in android/ and ios/ run them.
const COMMANDS: &[&str] = &["theme", "back"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
