// Only known product destinations may become URL fragments.
pub fn fragment(target: &str) -> Option<&'static str> {
    match target {
        "desktop-pro" => Some("desktop-pro"),
        "pro" => Some("all-platform"),
        "monthly" => Some("plan-monthly"),
        "yearly" => Some("plan-yearly"),
        "lifetime" => Some("plan-lifetime"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn pricing_targets_are_explicit() {
        assert_eq!(super::fragment("desktop-pro"), Some("desktop-pro"));
        assert_eq!(super::fragment("pro"), Some("all-platform"));
        for cycle in ["monthly", "yearly", "lifetime"] {
            assert_eq!(super::fragment(cycle).unwrap(), format!("plan-{cycle}"));
        }
        assert!(super::fragment("#unknown?source=app").is_none());
    }
}
