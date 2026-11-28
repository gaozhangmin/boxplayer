use serde_json::{json,Value};
pub(crate) fn apply(body:Value)->Value{
 let mut result=body.clone();let is_codex_oauth=true;let codex_fast_mode=false;
 const WEB_SEARCH_SOURCES_MARKER:&str="web_search_call.action.sources";
 let hosted_web_search_names:Vec<&str>=body["tools"].as_array().into_iter().flatten().filter_map(|tool|tool["type"].as_str().filter(|kind|kind.starts_with("web_search"))).collect();
    if is_codex_oauth {
        result["store"] = json!(false);
        if codex_fast_mode {
            result["service_tier"] = json!("priority");
        }

        const REASONING_MARKER: &str = "reasoning.encrypted_content";
        let mut includes: Vec<Value> = body
            .get("include")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        if !includes
            .iter()
            .any(|v| v.as_str() == Some(REASONING_MARKER))
        {
            includes.push(json!(REASONING_MARKER));
        }
        if !hosted_web_search_names.is_empty()
            && !includes
                .iter()
                .any(|v| v.as_str() == Some(WEB_SEARCH_SOURCES_MARKER))
        {
            includes.push(json!(WEB_SEARCH_SOURCES_MARKER));
        }
        result["include"] = json!(includes);

        if let Some(obj) = result.as_object_mut() {
            // —— 删除 ChatGPT 反代不接受的字段 ——
            obj.remove("max_output_tokens");
            obj.remove("temperature");
            obj.remove("top_p");

            // —— 兜底必填字段（or_insert：客户端送了什么就保留，否则注入默认值）——
            obj.entry("instructions".to_string()).or_insert(json!(""));
            obj.entry("tools".to_string()).or_insert(json!([]));
            // Anthropic 默认允许并行工具调用。优先保留上方已转换的显式设置，
            // 否则允许支持该能力的 Codex 模型在同一响应中批量调用独立工具。
            obj.entry("parallel_tool_calls".to_string())
                .or_insert(json!(true));

            // —— 强制覆盖 stream = true ——
            // 即便客户端误传 stream:false 也要覆盖，因为 codex-rs 永远 true，
            // 且 cc-switch SSE 解析层只支持流式响应。
            obj.insert("stream".to_string(), json!(true));
        }
    }

 result
}
