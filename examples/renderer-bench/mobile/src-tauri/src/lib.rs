// The app: the web build in the window of tauri.conf.json, with the plugins of src/plugins.rs.
// tvs writes both from tvs.config.ts.
mod plugins;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    plugins::add(tauri::Builder::default())
        .run(plugins::context(tauri::generate_context!()))
        .expect("the app could not start");
}
