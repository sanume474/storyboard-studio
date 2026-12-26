use serde::{Deserialize, Serialize};

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionItem {
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraItem {
    pub id: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub height: f64,
    pub rot: f64,
    pub tilt: f64,
    #[serde(default)]
    pub roll: f64,
    pub focal: f64,
    #[serde(default = "default_sensor_width")]
    pub sensor_width: f64,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
}

fn default_sensor_width() -> f64 {
    36.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActorItem {
    pub id: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub z: f64,
    pub rot: f64,
    #[serde(default = "default_actor_height")]
    pub height: f64,
    #[serde(default = "default_pose")]
    pub pose: String,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
}

fn default_actor_height() -> f64 {
    1.7
}

fn default_pose() -> String {
    "stand".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallItem {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
    #[serde(default = "default_wall_height")]
    pub height: f64,
    #[serde(default = "default_wall_thickness")]
    pub thickness: f64,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
}

fn default_wall_height() -> f64 {
    2.8
}

fn default_wall_thickness() -> f64 {
    0.16
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PropItem {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub z: f64,
    pub rot: f64,
    pub width: f64,
    pub depth: f64,
    pub height: f64,
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SceneData {
    #[serde(default)]
    pub collections: Vec<CollectionItem>,
    #[serde(default)]
    pub cameras: Vec<CameraItem>,
    #[serde(default)]
    pub actors: Vec<ActorItem>,
    #[serde(default)]
    pub walls: Vec<WallItem>,
    #[serde(default)]
    pub props: Vec<PropItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderRequest {
    pub scene: SceneData,
    pub camera_id: Option<String>,
    #[serde(default = "default_style")]
    pub style: String,
    #[serde(default = "default_width")]
    pub width: u32,
    #[serde(default = "default_height")]
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportBlendRequest {
    pub scene: SceneData,
    pub camera_id: Option<String>,
    #[serde(default = "default_style")]
    pub style: String,
    #[serde(default = "default_width")]
    pub width: u32,
    #[serde(default = "default_height")]
    pub height: u32,
    pub filepath: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCutInput {
    pub cut_number: String,
    pub frame: u32,
    pub camera_id: Option<String>,
    pub scene: SceneData,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSceneBlendRequest {
    pub cuts: Vec<ExportCutInput>,
    #[serde(default = "default_style")]
    pub style: String,
    #[serde(default = "default_width")]
    pub width: u32,
    #[serde(default = "default_height")]
    pub height: u32,
    pub filepath: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportBlendResponse {
    pub filepath: String,
}

fn default_style() -> String {
    "workbench".to_string()
}

fn default_width() -> u32 {
    768
}

fn default_height() -> u32 {
    432
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderResponse {
    pub image_base64: String,
    pub width: u32,
    pub height: u32,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderStatus {
    pub running: bool,
    pub blender_path: Option<String>,
    pub worker_path: Option<String>,
    pub blender_version: Option<String>,
    pub last_error: Option<String>,
}
