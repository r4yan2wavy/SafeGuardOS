use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// Root-owned application catalog shipped in the image. Only applications in
/// this file can ever be launched through the policy service.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogApp {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub icon: String,
    /// Absolute path executed directly (never through a shell).
    pub exec: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppCatalog {
    pub version: u32,
    pub apps: Vec<CatalogApp>,
}

impl AppCatalog {
    pub fn empty() -> Self {
        Self { version: 1, apps: Vec::new() }
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let bytes = std::fs::read(path).map_err(|error| format!("cannot read {}: {error}", path.display()))?;
        let catalog: Self = serde_json::from_slice(&bytes)
            .map_err(|error| format!("invalid catalog {}: {error}", path.display()))?;
        catalog.validate()?;
        Ok(catalog)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err(format!("unsupported catalog version {}", self.version));
        }
        let mut seen = HashSet::new();
        for app in &self.apps {
            if app.id.trim().is_empty() || app.id.len() > 64 {
                return Err("catalog app id is empty or too long".into());
            }
            if !app.id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_') {
                return Err(format!("catalog app id '{}' contains invalid characters", app.id));
            }
            if !seen.insert(app.id.clone()) {
                return Err(format!("duplicate catalog app id '{}'", app.id));
            }
            if !app.exec.starts_with('/') {
                return Err(format!("catalog app '{}' must use an absolute executable path", app.id));
            }
            if app.exec.contains('\n') || app.exec.contains('\0') {
                return Err(format!("catalog app '{}' has an invalid executable path", app.id));
            }
        }
        Ok(())
    }

    pub fn get(&self, id: &str) -> Option<&CatalogApp> {
        self.apps.iter().find(|app| app.id == id)
    }
}
