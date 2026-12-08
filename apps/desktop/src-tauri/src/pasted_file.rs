//! Reads a file whose path was pasted: clipboard managers (Raycast, Alfred) and Finder copies hand the web view
//! a path instead of the image, and the web view cannot read the disk itself. Only images and PDFs, the files a
//! pasted path almost always means, and only up to the attachment size limit.

use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::Serialize;

/// The largest attachment a message takes (MAX_ATTACHMENT_BYTES for a PDF in the protocol).
const MAX_PASTED_FILE_BYTES: u64 = 20 * 1024 * 1024;
const PASTABLE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "pdf"];

/// A pasted file's name and bytes (base64), for the UI to check and attach like a picked file.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PastedFile {
    pub name: String,
    pub data: String,
}

/// The path a pasted line means: an absolute path, `~/…`, or a `file://` URL.
pub fn resolve(raw: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    let text = raw.trim();
    let path = if let Some(url) = text.strip_prefix("file://") {
        let decoded = percent_decode(url)?;
        // file:///C:/… on Windows keeps a leading slash before the drive letter.
        let trimmed = if decoded.len() > 2 && decoded.as_bytes().get(2) == Some(&b':') { decoded[1..].to_owned() } else { decoded };
        PathBuf::from(trimmed)
    } else if let Some(rest) = text.strip_prefix("~/") {
        home.ok_or("no home directory")?.join(rest)
    } else {
        PathBuf::from(text)
    };
    if !path.is_absolute() {
        return Err("not an absolute path".to_owned());
    }
    let extension = path.extension().and_then(|ext| ext.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    if !PASTABLE_EXTENSIONS.contains(&extension.as_str()) {
        return Err("only images and PDFs are attached from a pasted path".to_owned());
    }
    Ok(path)
}

fn percent_decode(text: &str) -> Result<String, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = text.get(index + 1..index + 3).ok_or("bad escape in file URL")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "bad escape in file URL")?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "file URL is not UTF-8".to_owned())
}

pub fn read(raw: &str, home: Option<&Path>) -> Result<PastedFile, String> {
    let path = resolve(raw, home)?;
    let metadata = std::fs::metadata(&path).map_err(|err| format!("cannot open {}: {err}", path.display()))?;
    if !metadata.is_file() {
        return Err(format!("{} is not a file", path.display()));
    }
    if metadata.len() > MAX_PASTED_FILE_BYTES {
        return Err(format!("{} is larger than 20 MB", path.display()));
    }
    let bytes = std::fs::read(&path).map_err(|err| format!("cannot read {}: {err}", path.display()))?;
    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "file".to_owned());
    Ok(PastedFile { name, data: STANDARD.encode(bytes) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_absolute_paths_home_paths_and_file_urls() {
        let home = Path::new("/Users/qa");
        assert_eq!(resolve("/tmp/shot.png", Some(home)), Ok(PathBuf::from("/tmp/shot.png")));
        assert_eq!(resolve("  ~/Desktop/a.PDF \n", Some(home)), Ok(PathBuf::from("/Users/qa/Desktop/a.PDF")));
        assert_eq!(
            resolve("file:///Users/qa/Library/Application%20Support/clip/dyn-1.png", Some(home)),
            Ok(PathBuf::from("/Users/qa/Library/Application Support/clip/dyn-1.png"))
        );
    }

    #[test]
    fn refuses_relative_paths_and_files_that_are_not_images_or_pdfs() {
        assert!(resolve("shot.png", None).is_err());
        assert!(resolve("/Users/qa/.ssh/id_ed25519", None).is_err());
        assert!(resolve("/etc/passwd", None).is_err());
        assert!(resolve("/Users/qa/notes.txt", None).is_err());
    }

    #[test]
    fn reads_a_pasted_image_with_its_name() {
        let dir = std::env::temp_dir().join(format!("pasted-file-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let file = dir.join("dyn 1.png");
        std::fs::write(&file, [0x89, b'P', b'N', b'G']).expect("write");
        let pasted = read(file.to_str().expect("utf-8 path"), None).expect("read");
        assert_eq!(pasted, PastedFile { name: "dyn 1.png".to_owned(), data: "iVBORw==".to_owned() });
        assert!(read(dir.join("missing.png").to_str().expect("utf-8 path"), None).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
