// The desktop app's binary: the app of lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    renderer_bench_lib::run();
}
