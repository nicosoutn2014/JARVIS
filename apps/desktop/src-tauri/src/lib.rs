use std::sync::Mutex;
use sysinfo::System;
use tauri::State;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemVitals {
    /// 0–100 host CPU utilization.
    cpu: f32,
    /// 0–100 host RAM used / total.
    memory: f32,
}

struct VitalsState {
    sys: Mutex<System>,
}

#[tauri::command]
fn system_vitals(state: State<'_, VitalsState>) -> SystemVitals {
    let mut sys = state.sys.lock().expect("vitals lock");
    // Second refresh (after the previous poll) yields a meaningful CPU delta.
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let total = sys.total_memory().max(1);
    let memory = (sys.used_memory() as f64 / total as f64) * 100.0;
    SystemVitals {
        cpu: sys.global_cpu_usage().clamp(0.0, 100.0),
        memory: memory.clamp(0.0, 100.0) as f32,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(VitalsState {
            sys: Mutex::new(System::new()),
        })
        .invoke_handler(tauri::generate_handler![system_vitals])
        .run(tauri::generate_context!())
        .expect("error while running Jarvis desktop");
}
