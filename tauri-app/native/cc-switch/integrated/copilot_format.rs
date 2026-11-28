use serde::{Serialize,Deserialize};
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CodexCopilotApiFormat {
    #[default]
    Auto,
    OpenaiResponses,
    OpenaiChat,
}
