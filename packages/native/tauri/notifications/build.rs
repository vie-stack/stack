const COMMANDS: &[&str] = &[
    "permission",
    "request_permission",
    "can_schedule",
    "show",
    "schedule",
    "cancel",
    "scheduled",
    "take_opened",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
