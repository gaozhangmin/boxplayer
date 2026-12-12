use crate::settings::AppError;
use flate2::read::ZlibDecoder;
use std::{
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
};

const MAX_REMOTE_PROBE_BYTES: usize = 64 * 1024 * 1024;
const HTTP_BUFFER_BYTES: usize = 256 * 1024;
const MAX_BOX_METADATA_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedCue {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone)]
pub enum ContainerLocation {
    Local(std::path::PathBuf),
    Http(String),
}

pub fn is_bitmap_subtitle_codec(codec: &str) -> bool {
    let lower = codec.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "pgs"
            | "hdmv_pgs_subtitle"
            | "s_hdmv/pgs"
            | "dvdsub"
            | "dvd_subtitle"
            | "s_vobsub"
            | "vobsub"
            | "dvbsub"
            | "dvb_subtitle"
            | "s_dvbsub"
            | "xsub"
            | "pgssub"
    )
}

fn err(code: &'static str, message: impl Into<String>, retryable: bool) -> AppError {
    AppError::new(code, message, retryable)
}

trait ReadSeek: Read + Seek {}
impl<T: Read + Seek> ReadSeek for T {}

struct HttpRangeReader {
    client: reqwest::Client,
    runtime: tokio::runtime::Handle,
    url: String,
    len: u64,
    pos: u64,
    buf_start: u64,
    buf: Vec<u8>,
    bytes_fetched: usize,
    max_fetched: usize,
}

impl HttpRangeReader {
    fn open(url: String, max_fetched: usize) -> Result<Self, AppError> {
        let parsed = url::Url::parse(&url)
            .map_err(|_| err("SUBTITLE_SOURCE", "媒体字幕来源地址无效", false))?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err(err("SUBTITLE_SOURCE", "不支持的媒体字幕来源协议", false));
        }
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|_| err("SUBTITLE_SOURCE", "异步运行时不可用", true))?;
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|_| err("SUBTITLE_SOURCE", "无法初始化字幕读取连接", true))?;
        let (first_chunk, total_len) = runtime.block_on(async {
            let response = client
                .get(&url)
                .header(reqwest::header::RANGE, format!("bytes=0-{}", HTTP_BUFFER_BYTES - 1))
                .send()
                .await
                .map_err(|_| err("SUBTITLE_SOURCE", "无法读取媒体容器中的字幕轨道", true))?;
            if !response.status().is_success() && response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
                return Err(err("SUBTITLE_SOURCE", "媒体流不支持读取内嵌字幕", true));
            }
            let total_len = if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
                response
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.rsplit('/').next())
                    .and_then(|v| v.parse::<u64>().ok())
                    .ok_or_else(|| err("SUBTITLE_SOURCE", "媒体流未返回长度信息", true))?
            } else {
                response
                    .headers()
                    .get(reqwest::header::CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<u64>().ok())
                    .ok_or_else(|| err("SUBTITLE_SOURCE", "媒体流不支持 Range 读取", true))?
            };
            let bytes = response
                .bytes()
                .await
                .map_err(|_| err("SUBTITLE_SOURCE", "读取媒体容器头失败", true))?;
            Ok::<_, AppError>((bytes.to_vec(), total_len))
        })?;
        Ok(Self {
            client,
            runtime,
            url,
            len: total_len,
            pos: 0,
            buf_start: 0,
            bytes_fetched: first_chunk.len(),
            buf: first_chunk,
            max_fetched,
        })
    }

    fn fill_at(&mut self, offset: u64) -> std::io::Result<()> {
        if offset >= self.len {
            self.buf.clear();
            self.buf_start = offset;
            return Ok(());
        }
        if self.bytes_fetched >= self.max_fetched {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                "remote container inspection limit exceeded",
            ));
        }
        let end = (offset + HTTP_BUFFER_BYTES as u64 - 1).min(self.len - 1);
        let url = self.url.clone();
        let client = self.client.clone();
        let bytes = self
            .runtime
            .block_on(async move {
                let response = client
                    .get(&url)
                    .header(reqwest::header::RANGE, format!("bytes={offset}-{end}"))
                    .send()
                    .await
                    .map_err(|_| std::io::Error::new(std::io::ErrorKind::Other, "range failed"))?;
                if !response.status().is_success() && response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
                    return Err(std::io::Error::new(std::io::ErrorKind::Other, "range rejected"));
                }
                response
                    .bytes()
                    .await
                    .map(|b| b.to_vec())
                    .map_err(|_| std::io::Error::new(std::io::ErrorKind::Other, "range body failed"))
            })?;
        self.bytes_fetched += bytes.len();
        self.buf_start = offset;
        self.buf = bytes;
        Ok(())
    }
}

impl Read for HttpRangeReader {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.len || out.is_empty() {
            return Ok(0);
        }
        let buf_end = self.buf_start + self.buf.len() as u64;
        if self.pos < self.buf_start || self.pos >= buf_end {
            self.fill_at(self.pos)?;
        }
        if self.buf.is_empty() {
            return Ok(0);
        }
        let start = (self.pos - self.buf_start) as usize;
        let available = self.buf.len().saturating_sub(start);
        if available == 0 {
            return Ok(0);
        }
        let take = available.min(out.len());
        out[..take].copy_from_slice(&self.buf[start..start + take]);
        self.pos += take as u64;
        Ok(take)
    }
}

impl Seek for HttpRangeReader {
    fn seek(&mut self, style: SeekFrom) -> std::io::Result<u64> {
        let next = match style {
            SeekFrom::Start(v) => v as i128,
            SeekFrom::Current(d) => self.pos as i128 + d as i128,
            SeekFrom::End(d) => self.len as i128 + d as i128,
        };
        if next < 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "negative seek",
            ));
        }
        self.pos = next as u64;
        Ok(self.pos)
    }
}

pub fn extract_embedded_subtitles(
    location: &ContainerLocation,
    src_id: Option<i64>,
    sub_ordinal: usize,
) -> Result<Vec<ExtractedCue>, AppError> {
    let mut reader: Box<dyn ReadSeek> = match location {
        ContainerLocation::Local(path) => {
            let file = File::open(path).map_err(|_| {
                err("SUBTITLE_SOURCE", "无法打开本地视频文件以读取内嵌字幕", false)
            })?;
            Box::new(BufReader::with_capacity(256 * 1024, file))
        }
        ContainerLocation::Http(url) => Box::new(HttpRangeReader::open(url.clone(), MAX_REMOTE_PROBE_BYTES)?),
    };
    extract_from_reader(&mut *reader, src_id, sub_ordinal)
}

fn extract_from_reader<R: Read + Seek + ?Sized>(
    reader: &mut R,
    src_id: Option<i64>,
    sub_ordinal: usize,
) -> Result<Vec<ExtractedCue>, AppError> {
    let len = reader
        .seek(SeekFrom::End(0))
        .map_err(|_| err("SUBTITLE_CONTAINER", "无法确定媒体文件大小", false))?;
    reader
        .seek(SeekFrom::Start(0))
        .map_err(|_| err("SUBTITLE_CONTAINER", "无法读取媒体容器头", false))?;
    let mut magic = [0u8; 12];
    let n = reader.read(&mut magic).unwrap_or(0);
    reader.seek(SeekFrom::Start(0)).map_err(AppError::io)?;

    if n >= 4 && magic[0..4] == [0x1A, 0x45, 0xDF, 0xA3] {
        return extract_mkv(reader, len, src_id, sub_ordinal);
    }
    if n >= 8 && matches!(&magic[4..8], b"ftyp" | b"moov" | b"mdat" | b"wide" | b"free") {
        return extract_mp4(reader, len, src_id, sub_ordinal);
    }
    Err(err(
        "UNSUPPORTED_CONTAINER",
        "当前视频格式暂不支持提取内嵌字幕，请加载外置文本字幕或使用在线字幕搜索",
        false,
    ))
}

// ---------------------------------------------------------------------------
// Matroska / WebM (MKV) EBML Extractor
// ---------------------------------------------------------------------------

#[derive(Default, Clone)]
struct MkvCompression {
    algo: Option<u64>,
    settings: Vec<u8>,
}

#[derive(Default, Clone)]
struct MkvTrackInfo {
    number: u64,
    track_type: u64,
    codec_id: String,
    compression: MkvCompression,
}

fn read_vint_id<R: Read + ?Sized>(r: &mut R) -> std::io::Result<Option<(u32, usize)>> {
    let mut first = [0u8; 1];
    if r.read(&mut first)? == 0 {
        return Ok(None);
    }
    let b = first[0];
    if b == 0 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid ebml id"));
    }
    let width = b.leading_zeros() as usize + 1;
    if width > 4 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "ebml id too wide"));
    }
    let mut val = u32::from(b);
    for _ in 1..width {
        let mut next = [0u8; 1];
        r.read_exact(&mut next)?;
        val = (val << 8) | u32::from(next[0]);
    }
    Ok(Some((val, width)))
}

fn read_vint_size<R: Read + ?Sized>(r: &mut R) -> std::io::Result<(Option<u64>, usize)> {
    let mut first = [0u8; 1];
    r.read_exact(&mut first)?;
    let b = first[0];
    if b == 0 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid ebml size"));
    }
    let width = b.leading_zeros() as usize + 1;
    if width > 8 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "ebml size too wide"));
    }
    let mask = if width == 8 { 0 } else { (1u8 << (8 - width)) - 1 };
    let mut val = u64::from(b & mask);
    let mut all_ones = (b & mask) == mask;
    for _ in 1..width {
        let mut next = [0u8; 1];
        r.read_exact(&mut next)?;
        if next[0] != 0xFF {
            all_ones = false;
        }
        val = (val << 8) | u64::from(next[0]);
    }
    Ok((if all_ones { None } else { Some(val) }, width))
}

fn read_vint_num(bytes: &[u8]) -> Option<(u64, usize)> {
    let &b = bytes.first()?;
    if b == 0 {
        return None;
    }
    let width = b.leading_zeros() as usize + 1;
    if width > 8 || width > bytes.len() {
        return None;
    }
    let mask = if width == 8 { 0 } else { (1u8 << (8 - width)) - 1 };
    let mut val = u64::from(b & mask);
    for &byte in &bytes[1..width] {
        val = (val << 8) | u64::from(byte);
    }
    Some((val, width))
}

fn read_uint_be<R: Read + ?Sized>(r: &mut R, size: u64) -> std::io::Result<u64> {
    if size > 8 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "uint too large"));
    }
    let mut buf = [0u8; 8];
    let slice = &mut buf[8 - size as usize..];
    r.read_exact(slice)?;
    Ok(u64::from_be_bytes(buf))
}

fn read_bytes_bounded<R: Read + ?Sized>(r: &mut R, size: u64, cap: usize) -> std::io::Result<Vec<u8>> {
    if size > cap as u64 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "element exceeds cap"));
    }
    let mut buf = vec![0u8; size as usize];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

fn mkv_element_end(start: u64, size: Option<u64>, limit: u64) -> u64 {
    size.map(|s| start.saturating_add(s).min(limit)).unwrap_or(limit)
}

fn parse_mkv_tracks<R: Read + Seek + ?Sized>(
    r: &mut R,
    end: u64,
) -> Result<Vec<MkvTrackInfo>, AppError> {
    let mut tracks = Vec::new();
    while r.stream_position().unwrap_or(end) < end {
        let Some((id, _)) = read_vint_id(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 轨道表读取失败", false))? else {
            break;
        };
        let (size, _) = read_vint_size(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 轨道大小无效", false))?;
        let payload_start = r.stream_position().map_err(AppError::io)?;
        let elem_end = mkv_element_end(payload_start, size, end);
        if id == 0xAE {
            let mut info = MkvTrackInfo::default();
            while r.stream_position().unwrap_or(elem_end) < elem_end {
                let Some((fid, _)) = read_vint_id(r).map_err(AppError::io)? else { break };
                let (fsize, _) = read_vint_size(r).map_err(AppError::io)?;
                let fstart = r.stream_position().map_err(AppError::io)?;
                let fend = mkv_element_end(fstart, fsize, elem_end);
                match (fid, fsize) {
                    (0xD7, Some(n)) => info.number = read_uint_be(r, n).unwrap_or(0),
                    (0x83, Some(n)) => info.track_type = read_uint_be(r, n).unwrap_or(0),
                    (0x86, Some(n)) => {
                        let bytes = read_bytes_bounded(r, n, 256).unwrap_or_default();
                        info.codec_id = String::from_utf8_lossy(&bytes).trim_end_matches('\0').to_string();
                    }
                    (0x6D80, _) => {
                        parse_mkv_content_encodings(r, fend, &mut info.compression)?;
                    }
                    _ => {
                        r.seek(SeekFrom::Start(fend)).map_err(AppError::io)?;
                    }
                }
                if r.stream_position().unwrap_or(fend) != fend {
                    r.seek(SeekFrom::Start(fend)).map_err(AppError::io)?;
                }
            }
            if info.number > 0 {
                tracks.push(info);
            }
        }
        r.seek(SeekFrom::Start(elem_end)).map_err(AppError::io)?;
    }
    Ok(tracks)
}

fn parse_mkv_content_encodings<R: Read + Seek + ?Sized>(
    r: &mut R,
    end: u64,
    compression: &mut MkvCompression,
) -> Result<(), AppError> {
    while r.stream_position().unwrap_or(end) < end {
        let Some((id, _)) = read_vint_id(r).map_err(AppError::io)? else { break };
        let (size, _) = read_vint_size(r).map_err(AppError::io)?;
        let start = r.stream_position().map_err(AppError::io)?;
        let elem_end = mkv_element_end(start, size, end);
        match id {
            0x6240 | 0x5034 => parse_mkv_content_encodings(r, elem_end, compression)?,
            0x4254 => {
                if let Some(n) = size {
                    compression.algo = read_uint_be(r, n).ok();
                }
            }
            0x4255 => {
                if let Some(n) = size {
                    compression.settings = read_bytes_bounded(r, n, 1024).unwrap_or_default();
                }
            }
            _ => {}
        }
        r.seek(SeekFrom::Start(elem_end)).map_err(AppError::io)?;
    }
    Ok(())
}

fn decode_mkv_block_payload(raw: &[u8], compression: &MkvCompression) -> Result<Vec<u8>, AppError> {
    match compression.algo {
        None => Ok(raw.to_vec()),
        Some(0) => {
            let decoder = ZlibDecoder::new(raw);
            let mut out = Vec::new();
            decoder
                .take(256 * 1024)
                .read_to_end(&mut out)
                .map_err(|_| err("SUBTITLE_CONTAINER", "MKV 压缩字幕解压失败", false))?;
            Ok(out)
        }
        Some(3) => {
            let mut out = Vec::with_capacity(compression.settings.len() + raw.len());
            out.extend_from_slice(&compression.settings);
            out.extend_from_slice(raw);
            Ok(out)
        }
        Some(_) => Err(err(
            "SUBTITLE_CONTAINER",
            "暂不支持该 MKV 字幕压缩编码",
            false,
        )),
    }
}

fn parse_mkv_block_header(payload: &[u8]) -> Option<(u64, i16, usize)> {
    let (track_num, vint_len) = read_vint_num(payload)?;
    if payload.len() < vint_len + 3 {
        return None;
    }
    let rel_time = i16::from_be_bytes([payload[vint_len], payload[vint_len + 1]]);
    let flags = payload[vint_len + 2];
    let lacing = (flags >> 1) & 0x03;
    if lacing != 0 {
        return None;
    }
    Some((track_num, rel_time, vint_len + 3))
}

fn clean_mkv_cue_text(raw: &str, codec_id: &str) -> String {
    if codec_id == "S_TEXT/ASS" || codec_id == "S_TEXT/SSA" {
        // MKV ASS/SSA block: ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text
        let mut parts = raw.splitn(9, ',');
        let text = parts.nth(8).unwrap_or(raw);
        return strip_ass_markup(text);
    }
    strip_srt_vtt_markup(raw)
}

pub(crate) fn strip_ass_markup(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '{' {
            let mut tag = String::new();
            for inner in chars.by_ref() {
                if inner == '}' {
                    break;
                }
                tag.push(inner);
            }
            if tag.contains("\\p1") {
                return String::new();
            }
            continue;
        }
        if ch == '\\' {
            match chars.peek().copied() {
                Some('N') | Some('n') => {
                    chars.next();
                    out.push('\n');
                    continue;
                }
                Some('h') => {
                    chars.next();
                    out.push(' ');
                    continue;
                }
                _ => {}
            }
        }
        out.push(ch);
    }
    out.replace('\r', "").trim().to_string()
}

pub(crate) fn strip_srt_vtt_markup(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_tag = false;
    for ch in text.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string()
}

fn extract_mkv<R: Read + Seek + ?Sized>(
    r: &mut R,
    file_len: u64,
    src_id: Option<i64>,
    sub_ordinal: usize,
) -> Result<Vec<ExtractedCue>, AppError> {
    let mut timecode_scale_ns: u64 = 1_000_000;
    let mut segment_end = file_len;
    let mut segment_found = false;

    while r.stream_position().unwrap_or(file_len) < file_len {
        let Some((id, _)) = read_vint_id(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 解析失败", false))? else {
            break;
        };
        let (size, _) = read_vint_size(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 大小无效", false))?;
        let start = r.stream_position().map_err(AppError::io)?;
        let elem_end = mkv_element_end(start, size, file_len);
        if id == 0x18538067 {
            segment_found = true;
            segment_end = elem_end;
            break;
        }
        r.seek(SeekFrom::Start(elem_end)).map_err(AppError::io)?;
    }

    if !segment_found {
        return Err(err("SUBTITLE_CONTAINER", "未找到 MKV 媒体段", false));
    }

    let mut target: Option<MkvTrackInfo> = None;
    let mut cues = Vec::new();

    while r.stream_position().unwrap_or(segment_end) < segment_end {
        let Some((id, _)) = read_vint_id(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 结构读取失败", false))? else {
            break;
        };
        let (size, _) = read_vint_size(r).map_err(|_| err("SUBTITLE_CONTAINER", "MKV 节点大小无效", false))?;
        let start = r.stream_position().map_err(AppError::io)?;
        let elem_end = mkv_element_end(start, size, segment_end);

        match id {
            0x1549A966 => {
                // Segment Info
                while r.stream_position().unwrap_or(elem_end) < elem_end {
                    let Some((iid, _)) = read_vint_id(r).map_err(AppError::io)? else { break };
                    let (isize, _) = read_vint_size(r).map_err(AppError::io)?;
                    let istart = r.stream_position().map_err(AppError::io)?;
                    let iend = mkv_element_end(istart, isize, elem_end);
                    if iid == 0x2AD7B1 {
                        if let Some(n) = isize {
                            if let Ok(scale) = read_uint_be(r, n) {
                                if scale > 0 {
                                    timecode_scale_ns = scale;
                                }
                            }
                        }
                    }
                    r.seek(SeekFrom::Start(iend)).map_err(AppError::io)?;
                }
            }
            0x1654AE6B => {
                let tracks = parse_mkv_tracks(r, elem_end)?;
                let sub_tracks: Vec<&MkvTrackInfo> = tracks.iter().filter(|t| t.track_type == 0x11).collect();
                let picked = src_id
                    .and_then(|sid| sub_tracks.iter().find(|t| t.number as i64 == sid).copied())
                    .or_else(|| sub_tracks.get(sub_ordinal).copied())
                    .cloned()
                    .ok_or_else(|| err("SUBTITLE_NOT_FOUND", "未在 MKV 中找到对应的字幕轨道", false))?;
                if is_bitmap_subtitle_codec(&picked.codec_id) {
                    return Err(err(
                        "IMAGE_SUBTITLE_UNSUPPORTED",
                        "当前轨道为图形字幕（PGS/DVD/DVB/VobSub），暂不支持 AI 文字翻译，请选择文本字幕或加载外置字幕",
                        false,
                    ));
                }
                if !matches!(
                    picked.codec_id.as_str(),
                    "S_TEXT/UTF8" | "S_TEXT/ASCII" | "S_TEXT/ASS" | "S_TEXT/SSA" | "S_TEXT/WEBVTT"
                ) {
                    return Err(err(
                        "SUBTITLE_CODEC_UNSUPPORTED",
                        format!("暂不支持提取字幕编码 {} 进行翻译", picked.codec_id),
                        false,
                    ));
                }
                target = Some(picked);
            }
            0x1F43B675 => {
                let Some(ref track) = target else {
                    r.seek(SeekFrom::Start(elem_end)).map_err(AppError::io)?;
                    continue;
                };
                let mut cluster_timecode: u64 = 0;
                while r.stream_position().unwrap_or(elem_end) < elem_end {
                    let Ok(Some((cid, _))) = read_vint_id(r) else { break };
                    let Ok((csize, _)) = read_vint_size(r) else { break };
                    let cstart = r.stream_position().map_err(AppError::io)?;
                    let cend = mkv_element_end(cstart, csize, elem_end);
                    match cid {
                        0xE7 => {
                            if let Some(n) = csize {
                                cluster_timecode = read_uint_be(r, n).unwrap_or(0);
                            }
                        }
                        0xA3 => {
                            // SimpleBlock
                            if let Some(n) = csize.filter(|&s| s >= 4 && s <= 512 * 1024) {
                                let peek_len = n.min(12) as usize;
                                let mut head = vec![0u8; peek_len];
                                if r.read_exact(&mut head).is_ok() {
                                    if let Some((tnum, rel, hdr_len)) = parse_mkv_block_header(&head) {
                                        if tnum == track.number {
                                            let rem = n as usize - peek_len;
                                            let mut full = head;
                                            if rem > 0 {
                                                let old_len = full.len();
                                                full.resize(old_len + rem, 0);
                                                r.read_exact(&mut full[old_len..]).map_err(AppError::io)?;
                                            }
                                            if let Ok(raw_bytes) = decode_mkv_block_payload(&full[hdr_len..], &track.compression) {
                                                let text = clean_mkv_cue_text(&String::from_utf8_lossy(&raw_bytes), &track.codec_id);
                                                if !text.is_empty() {
                                                    let start_ticks = (cluster_timecode as i128 + rel as i128).max(0) as u128;
                                                    let start_ms = (start_ticks * timecode_scale_ns as u128 / 1_000_000) as u64;
                                                    cues.push(ExtractedCue {
                                                        start_ms,
                                                        end_ms: start_ms + 4000,
                                                        text,
                                                    });
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        0xA0 => {
                            // BlockGroup
                            let mut block_bytes: Option<Vec<u8>> = None;
                            let mut duration_ticks: Option<u64> = None;
                            while r.stream_position().unwrap_or(cend) < cend {
                                let Ok(Some((bid, _))) = read_vint_id(r) else { break };
                                let Ok((bsize, _)) = read_vint_size(r) else { break };
                                let bstart = r.stream_position().map_err(AppError::io)?;
                                let bend = mkv_element_end(bstart, bsize, cend);
                                match (bid, bsize) {
                                    (0xA1, Some(n)) if (4..=512 * 1024).contains(&n) => {
                                        let peek_len = n.min(12) as usize;
                                        let mut head = vec![0u8; peek_len];
                                        if r.read_exact(&mut head).is_ok() {
                                            if let Some((tnum, _, _)) = parse_mkv_block_header(&head) {
                                                if tnum == track.number {
                                                    let rem = n as usize - peek_len;
                                                    if rem > 0 {
                                                        let old_len = head.len();
                                                        head.resize(old_len + rem, 0);
                                                        r.read_exact(&mut head[old_len..]).map_err(AppError::io)?;
                                                    }
                                                    block_bytes = Some(head);
                                                }
                                            }
                                        }
                                    }
                                    (0x9B, Some(n)) if block_bytes.is_some() => {
                                        duration_ticks = read_uint_be(r, n).ok();
                                    }
                                    _ => {}
                                }
                                r.seek(SeekFrom::Start(bend)).map_err(AppError::io)?;
                            }
                            if let Some(full) = block_bytes {
                                if let Some((_, rel, hdr_len)) = parse_mkv_block_header(&full) {
                                    if let Ok(raw_bytes) = decode_mkv_block_payload(&full[hdr_len..], &track.compression) {
                                        let text = clean_mkv_cue_text(&String::from_utf8_lossy(&raw_bytes), &track.codec_id);
                                        if !text.is_empty() {
                                            let start_ticks = (cluster_timecode as i128 + rel as i128).max(0) as u128;
                                            let start_ms = (start_ticks * timecode_scale_ns as u128 / 1_000_000) as u64;
                                            let dur_ms = duration_ticks
                                                .map(|d| (d as u128 * timecode_scale_ns as u128 / 1_000_000) as u64)
                                                .unwrap_or(4000)
                                                .max(300);
                                            cues.push(ExtractedCue {
                                                start_ms,
                                                end_ms: start_ms + dur_ms,
                                                text,
                                            });
                                        }
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                    r.seek(SeekFrom::Start(cend)).map_err(AppError::io)?;
                }
            }
            _ => {}
        }
        r.seek(SeekFrom::Start(elem_end)).map_err(AppError::io)?;
    }

    if target.is_none() {
        return Err(err("SUBTITLE_NOT_FOUND", "MKV 容器中未找到文本字幕轨道", false));
    }
    normalize_cue_timings(&mut cues);
    Ok(cues)
}

fn normalize_cue_timings(cues: &mut Vec<ExtractedCue>) {
    cues.sort_by_key(|c| c.start_ms);
    for i in 0..cues.len() {
        if i + 1 < cues.len() && cues[i].end_ms > cues[i + 1].start_ms {
            cues[i].end_ms = cues[i + 1].start_ms.max(cues[i].start_ms + 250);
        }
        if cues[i].end_ms <= cues[i].start_ms {
            cues[i].end_ms = cues[i].start_ms + 1500;
        }
    }
}

// ---------------------------------------------------------------------------
// MP4 / MOV (ISO BMFF) Extractor
// ---------------------------------------------------------------------------

#[derive(Default)]
struct Mp4Track {
    track_id: u32,
    handler: [u8; 4],
    timescale: u32,
    codec: [u8; 4],
    stts: Vec<(u32, u32)>,
    stsc: Vec<(u32, u32)>,
    stsz_uniform: u32,
    stsz_entries: Vec<u32>,
    chunk_offsets: Vec<u64>,
}

fn read_box_header<R: Read + Seek + ?Sized>(r: &mut R, limit: u64) -> std::io::Result<Option<([u8; 4], u64, u64)>> {
    let pos = r.stream_position()?;
    if pos + 8 > limit {
        return Ok(None);
    }
    let mut buf = [0u8; 8];
    r.read_exact(&mut buf)?;
    let size32 = u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as u64;
    let kind = [buf[4], buf[5], buf[6], buf[7]];
    let (total_size, header_len) = if size32 == 1 {
        if pos + 16 > limit {
            return Ok(None);
        }
        let mut ext = [0u8; 8];
        r.read_exact(&mut ext)?;
        (u64::from_be_bytes(ext), 16)
    } else if size32 == 0 {
        (limit - pos, 8)
    } else {
        (size32, 8)
    };
    if total_size < header_len {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid mp4 box size"));
    }
    let end = (pos + total_size).min(limit);
    Ok(Some((kind, pos + header_len, end)))
}

fn read_u32_be(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

fn read_u64_be(b: &[u8]) -> u64 {
    u64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
}

fn parse_mp4_trak(data: &[u8]) -> Option<Mp4Track> {
    let mut track = Mp4Track::default();
    walk_mp4_boxes(data, &mut track);
    if track.track_id > 0 { Some(track) } else { None }
}

fn walk_mp4_boxes(buf: &[u8], track: &mut Mp4Track) {
    let mut pos = 0usize;
    while pos + 8 <= buf.len() {
        let size32 = read_u32_be(&buf[pos..pos + 4]) as usize;
        let kind = &buf[pos + 4..pos + 8];
        let (total, hdr) = if size32 == 1 && pos + 16 <= buf.len() {
            (read_u64_be(&buf[pos + 8..pos + 16]) as usize, 16)
        } else if size32 == 0 {
            (buf.len() - pos, 8)
        } else {
            (size32, 8)
        };
        if total < hdr || pos + total > buf.len() {
            break;
        }
        let body = &buf[pos + hdr..pos + total];
        match kind {
            b"mdia" | b"minf" | b"stbl" => walk_mp4_boxes(body, track),
            b"tkhd" if body.len() >= 24 => {
                let version = body[0];
                let off = if version == 1 { 20 } else { 12 };
                if off + 4 <= body.len() {
                    track.track_id = read_u32_be(&body[off..off + 4]);
                }
            }
            b"mdhd" if body.len() >= 24 => {
                let version = body[0];
                let off = if version == 1 { 20 } else { 12 };
                if off + 4 <= body.len() {
                    track.timescale = read_u32_be(&body[off..off + 4]);
                }
            }
            b"hdlr" if body.len() >= 12 => {
                track.handler.copy_from_slice(&body[8..12]);
            }
            b"stsd" if body.len() >= 16 => {
                let count = read_u32_be(&body[4..8]);
                if count >= 1 {
                    track.codec.copy_from_slice(&body[12..16]);
                }
            }
            b"stts" if body.len() >= 8 => {
                let count = read_u32_be(&body[4..8]) as usize;
                for i in 0..count.min((body.len() - 8) / 8) {
                    let o = 8 + i * 8;
                    track.stts.push((read_u32_be(&body[o..o + 4]), read_u32_be(&body[o + 4..o + 8])));
                }
            }
            b"stsc" if body.len() >= 8 => {
                let count = read_u32_be(&body[4..8]) as usize;
                for i in 0..count.min((body.len() - 8) / 12) {
                    let o = 8 + i * 12;
                    track.stsc.push((read_u32_be(&body[o..o + 4]), read_u32_be(&body[o + 4..o + 8])));
                }
            }
            b"stsz" if body.len() >= 12 => {
                track.stsz_uniform = read_u32_be(&body[4..8]);
                let count = read_u32_be(&body[8..12]) as usize;
                if track.stsz_uniform == 0 {
                    for i in 0..count.min((body.len() - 12) / 4) {
                        let o = 12 + i * 4;
                        track.stsz_entries.push(read_u32_be(&body[o..o + 4]));
                    }
                }
            }
            b"stco" if body.len() >= 8 => {
                let count = read_u32_be(&body[4..8]) as usize;
                for i in 0..count.min((body.len() - 8) / 4) {
                    let o = 8 + i * 4;
                    track.chunk_offsets.push(u64::from(read_u32_be(&body[o..o + 4])));
                }
            }
            b"co64" if body.len() >= 8 => {
                let count = read_u32_be(&body[4..8]) as usize;
                for i in 0..count.min((body.len() - 8) / 8) {
                    let o = 8 + i * 8;
                    track.chunk_offsets.push(read_u64_be(&body[o..o + 8]));
                }
            }
            _ => {}
        }
        pos += total;
    }
}

fn decode_wvtt_sample(data: &[u8]) -> Option<String> {
    let mut pos = 0usize;
    let mut lines = Vec::new();
    while pos + 8 <= data.len() {
        let size = read_u32_be(&data[pos..pos + 4]) as usize;
        let kind = &data[pos + 4..pos + 8];
        if size < 8 || pos + size > data.len() {
            break;
        }
        let body = &data[pos + 8..pos + size];
        if kind == b"vttc" {
            let mut inner = 0usize;
            while inner + 8 <= body.len() {
                let isize = read_u32_be(&body[inner..inner + 4]) as usize;
                let ikind = &body[inner + 4..inner + 8];
                if isize < 8 || inner + isize > body.len() {
                    break;
                }
                if ikind == b"payl" {
                    let text = strip_srt_vtt_markup(&String::from_utf8_lossy(&body[inner + 8..inner + isize]));
                    if !text.is_empty() {
                        lines.push(text);
                    }
                }
                inner += isize;
            }
        }
        pos += size;
    }
    if lines.is_empty() { None } else { Some(lines.join("\n")) }
}

fn extract_mp4<R: Read + Seek + ?Sized>(
    r: &mut R,
    file_len: u64,
    src_id: Option<i64>,
    sub_ordinal: usize,
) -> Result<Vec<ExtractedCue>, AppError> {
    let mut tracks = Vec::new();
    while let Some((kind, _start, end)) = read_box_header(r, file_len).map_err(|_| err("SUBTITLE_CONTAINER", "MP4 结构读取失败", false))? {
        if &kind == b"moov" {
            while let Some((mkind, mstart, mend)) = read_box_header(r, end).map_err(AppError::io)? {
                if &mkind == b"trak" {
                    let size = mend - mstart;
                    if size <= MAX_BOX_METADATA_BYTES as u64 {
                        let buf = read_bytes_bounded(r, size, MAX_BOX_METADATA_BYTES).map_err(AppError::io)?;
                        if let Some(track) = parse_mp4_trak(&buf) {
                            tracks.push(track);
                        }
                    }
                }
                r.seek(SeekFrom::Start(mend)).map_err(AppError::io)?;
            }
            break;
        }
        r.seek(SeekFrom::Start(end)).map_err(AppError::io)?;
    }

    let sub_tracks: Vec<&Mp4Track> = tracks
        .iter()
        .filter(|t| &t.handler == b"sbtl" || &t.handler == b"text")
        .collect();
    let picked = src_id
        .and_then(|sid| sub_tracks.iter().find(|t| i64::from(t.track_id) == sid).copied())
        .or_else(|| sub_tracks.get(sub_ordinal).copied())
        .ok_or_else(|| err("SUBTITLE_NOT_FOUND", "MP4 中未找到文本字幕轨道", false))?;

    if &picked.codec == b"mp4s" {
        return Err(err(
            "IMAGE_SUBTITLE_UNSUPPORTED",
            "当前轨道为图形字幕（VobSub），暂不支持 AI 文字翻译，请加载外置文本字幕",
            false,
        ));
    }
    if !matches!(&picked.codec, b"tx3g" | b"text" | b"wvtt") {
        return Err(err(
            "SUBTITLE_CODEC_UNSUPPORTED",
            format!("暂不支持提取 MP4 字幕编码 {}", String::from_utf8_lossy(&picked.codec)),
            false,
        ));
    }
    if picked.timescale == 0 || picked.chunk_offsets.is_empty() {
        return Err(err("SUBTITLE_CONTAINER", "MP4 字幕轨道时间轴无效", false));
    }

    // Expand sample durations from stts
    let mut times: Vec<(u64, u64)> = Vec::new();
    let mut cursor_ticks: u64 = 0;
    for &(count, delta) in &picked.stts {
        for _ in 0..count {
            let start_ms = (cursor_ticks as u128 * 1000 / u128::from(picked.timescale)) as u64;
            cursor_ticks = cursor_ticks.saturating_add(u64::from(delta));
            let end_ms = (cursor_ticks as u128 * 1000 / u128::from(picked.timescale)) as u64;
            times.push((start_ms, end_ms));
        }
    }

    let mut cues = Vec::new();
    let mut sample_idx = 0usize;
    let total_chunks = picked.chunk_offsets.len();
    for (chunk_idx, &chunk_offset) in picked.chunk_offsets.iter().enumerate() {
        let chunk_one_based = (chunk_idx + 1) as u32;
        let samples_in_chunk = picked
            .stsc
            .iter()
            .rev()
            .find(|&&(first, _)| chunk_one_based >= first)
            .map(|&(_, count)| count as usize)
            .unwrap_or(1);
        let mut offset = chunk_offset;
        for _ in 0..samples_in_chunk {
            if sample_idx >= times.len() || chunk_idx >= total_chunks {
                break;
            }
            let size = if picked.stsz_uniform > 0 {
                picked.stsz_uniform as usize
            } else if let Some(&sz) = picked.stsz_entries.get(sample_idx) {
                sz as usize
            } else {
                break;
            };
            let (start_ms, end_ms) = times[sample_idx];
            sample_idx += 1;
            if size == 0 || size > 256 * 1024 {
                offset = offset.saturating_add(size as u64);
                continue;
            }
            r.seek(SeekFrom::Start(offset)).map_err(AppError::io)?;
            let mut sample = vec![0u8; size];
            r.read_exact(&mut sample).map_err(AppError::io)?;
            offset = offset.saturating_add(size as u64);

            let text = if &picked.codec == b"wvtt" {
                decode_wvtt_sample(&sample)
            } else if sample.len() >= 2 {
                let len = u16::from_be_bytes([sample[0], sample[1]]) as usize;
                if len > 0 && 2 + len <= sample.len() {
                    let cleaned = strip_srt_vtt_markup(&String::from_utf8_lossy(&sample[2..2 + len]));
                    (!cleaned.is_empty()).then_some(cleaned)
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(text) = text {
                cues.push(ExtractedCue {
                    start_ms,
                    end_ms: end_ms.max(start_ms + 300),
                    text,
                });
            }
        }
    }
    Ok(cues)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn ebml_vint_size(len: u64) -> Vec<u8> {
        if len < 0x7F {
            vec![0x80 | (len as u8)]
        } else if len < 0x3FFF {
            let v = 0x4000u16 | (len as u16);
            v.to_be_bytes().to_vec()
        } else {
            let v = 0x2000_0000u32 | (len as u32);
            v.to_be_bytes().to_vec()
        }
    }

    fn ebml_elem(id: &[u8], body: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(id);
        out.extend_from_slice(&ebml_vint_size(body.len() as u64));
        out.extend_from_slice(body);
        out
    }

    #[test]
    fn extracts_srt_and_ass_tracks_from_synthetic_mkv_and_rejects_pgs() {
        let mut tracks_body = Vec::new();
        // Track 1: video
        let t1 = [
            ebml_elem(&[0xD7], &[1]),
            ebml_elem(&[0x83], &[1]),
            ebml_elem(&[0x86], b"V_MPEG4/ISO/AVC"),
        ]
        .concat();
        tracks_body.extend_from_slice(&ebml_elem(&[0xAE], &t1));
        // Track 2: S_TEXT/UTF8
        let t2 = [
            ebml_elem(&[0xD7], &[2]),
            ebml_elem(&[0x83], &[0x11]),
            ebml_elem(&[0x86], b"S_TEXT/UTF8"),
        ]
        .concat();
        tracks_body.extend_from_slice(&ebml_elem(&[0xAE], &t2));
        // Track 3: S_HDMV/PGS
        let t3 = [
            ebml_elem(&[0xD7], &[3]),
            ebml_elem(&[0x83], &[0x11]),
            ebml_elem(&[0x86], b"S_HDMV/PGS"),
        ]
        .concat();
        tracks_body.extend_from_slice(&ebml_elem(&[0xAE], &t3));

        // Cluster at 1000ms with BlockGroup for track 2
        let mut block = vec![0x82, 0x01, 0xF4, 0x00]; // track 2, +500ms, flags=0
        block.extend_from_slice(b"Hello <i>world</i>");
        let bg = [
            ebml_elem(&[0xA1], &block),
            ebml_elem(&[0x9B], &0x07D0u16.to_be_bytes()), // 2000ms
        ]
        .concat();
        let cluster = [
            ebml_elem(&[0xE7], &0x03E8u16.to_be_bytes()), // 1000ms
            ebml_elem(&[0xA0], &bg),
        ]
        .concat();

        let seg_body = [
            ebml_elem(&[0x15, 0x49, 0xA9, 0x66], &ebml_elem(&[0x2A, 0xD7, 0xB1], &1_000_000u32.to_be_bytes())),
            ebml_elem(&[0x16, 0x54, 0xAE, 0x6B], &tracks_body),
            ebml_elem(&[0x1F, 0x43, 0xB6, 0x75], &cluster),
        ]
        .concat();
        let mkv = [
            ebml_elem(&[0x1A, 0x45, 0xDF, 0xA3], &[]),
            ebml_elem(&[0x18, 0x53, 0x80, 0x67], &seg_body),
        ]
        .concat();

        let cues = extract_from_reader(&mut Cursor::new(&mkv), Some(2), 0).unwrap();
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].start_ms, 1500);
        assert_eq!(cues[0].end_ms, 3500);
        assert_eq!(cues[0].text, "Hello world");

        let err = extract_from_reader(&mut Cursor::new(&mkv), Some(3), 1).unwrap_err();
        assert_eq!(err.code, "IMAGE_SUBTITLE_UNSUPPORTED");
    }

    #[test]
    fn extracts_tx3g_subtitles_from_synthetic_mp4() {
        fn mp4_box(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
            let mut out = Vec::new();
            out.extend_from_slice(&((8 + body.len()) as u32).to_be_bytes());
            out.extend_from_slice(kind);
            out.extend_from_slice(body);
            out
        }
        let sample_text = b"Sample MP4 line";
        let mut sample = Vec::new();
        sample.extend_from_slice(&(sample_text.len() as u16).to_be_bytes());
        sample.extend_from_slice(sample_text);

        let ftyp = mp4_box(b"ftyp", b"isom\0\0\x02\0isom");
        let mdat_header_pos = ftyp.len();
        let mdat = mp4_box(b"mdat", &sample);
        let sample_offset = (mdat_header_pos + 8) as u32;

        let mut tkhd = vec![0u8; 24];
        tkhd[12..16].copy_from_slice(&2u32.to_be_bytes()); // track_id = 2
        let mut mdhd = vec![0u8; 24];
        mdhd[12..16].copy_from_slice(&1000u32.to_be_bytes()); // timescale = 1000
        let mut hdlr = vec![0u8; 16];
        hdlr[8..12].copy_from_slice(b"sbtl");
        let mut stsd = vec![0u8; 16];
        stsd[7] = 1;
        stsd[12..16].copy_from_slice(b"tx3g");
        let stts = [vec![0, 0, 0, 0, 0, 0, 0, 1], 1u32.to_be_bytes().to_vec(), 2500u32.to_be_bytes().to_vec()].concat();
        let stsc = [vec![0, 0, 0, 0, 0, 0, 0, 1], 1u32.to_be_bytes().to_vec(), 1u32.to_be_bytes().to_vec(), 1u32.to_be_bytes().to_vec()].concat();
        let stsz = [vec![0u8; 4], (sample.len() as u32).to_be_bytes().to_vec(), 1u32.to_be_bytes().to_vec()].concat();
        let stco = [vec![0, 0, 0, 0, 0, 0, 0, 1], sample_offset.to_be_bytes().to_vec()].concat();

        let stbl = mp4_box(b"stbl", &[
            mp4_box(b"stsd", &stsd),
            mp4_box(b"stts", &stts),
            mp4_box(b"stsc", &stsc),
            mp4_box(b"stsz", &stsz),
            mp4_box(b"stco", &stco),
        ].concat());
        let minf = mp4_box(b"minf", &stbl);
        let mdia = [mp4_box(b"mdhd", &mdhd), mp4_box(b"hdlr", &hdlr), minf].concat();
        let trak = mp4_box(b"trak", &[mp4_box(b"tkhd", &tkhd), mp4_box(b"mdia", &mdia)].concat());
        let moov = mp4_box(b"moov", &trak);
        let mp4 = [ftyp, mdat, moov].concat();

        let cues = extract_from_reader(&mut Cursor::new(&mp4), Some(2), 0).unwrap();
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].start_ms, 0);
        assert_eq!(cues[0].end_ms, 2500);
        assert_eq!(cues[0].text, "Sample MP4 line");
    }
}
