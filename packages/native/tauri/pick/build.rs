// The commands the page may call; the Kotlin and Swift classes in android/ and ios/ run the pickers.
const COMMANDS: &[&str] = &["pick_files", "pick_media", "read", "clear"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
