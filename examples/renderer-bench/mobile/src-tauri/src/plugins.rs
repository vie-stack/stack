// Written by tvs from tvs.config.ts (plugins, hotUpdate) on every build and run: do not edit.
#[allow(clippy::let_and_return)]
pub fn add<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_tvs_mobile::init());
    let builder = builder.plugin(tauri_plugin_tvs_photos::init());
    let builder = builder.plugin(tauri_plugin_tvs_share::init());
    let builder = builder.plugin(tauri_plugin_tvs_pick::init());
    let builder = builder.plugin(tauri_plugin_hot_update::init());
    builder
}

#[allow(dead_code, clippy::let_and_return)]
pub fn context<R: tauri::Runtime>(context: tauri::Context<R>) -> tauri::Context<R> {
    let context = tauri_plugin_hot_update::context(context);
    context
}
