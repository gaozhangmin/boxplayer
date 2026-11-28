//! Shared token bucket. Waiting never holds a lock; pause interrupts a throttled stream.
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
pub(crate) struct Limiter {
    rate: AtomicU64,
    state: Mutex<(Instant, f64)>,
}
impl Limiter {
    pub fn new(rate: u64) -> Self {
        Self {
            rate: AtomicU64::new(rate),
            state: Mutex::new((Instant::now(), 0.0)),
        }
    }
    pub fn set(&self, rate: u64) {
        self.rate.store(rate, Ordering::Relaxed)
    }
    pub async fn consume(&self, bytes: usize, cancel: &CancellationToken) -> bool {
        let mut remaining = bytes as f64;
        while remaining > 0.0 {
            if cancel.is_cancelled() {
                return false;
            }
            let rate = self.rate.load(Ordering::Relaxed);
            if rate == 0 {
                return true;
            }
            let wait = {
                let mut state = self.state.lock().await;
                let now = Instant::now();
                state.1 = (state.1 + now.duration_since(state.0).as_secs_f64() * rate as f64)
                    .min(rate as f64 * 0.1);
                state.0 = now;
                let used = state.1.min(remaining);
                state.1 -= used;
                remaining -= used;
                Duration::from_secs_f64(
                    (remaining.min((rate as f64 * 0.1).max(1.0)) / rate as f64).max(0.001),
                )
            };
            if remaining > 0.0 {
                tokio::select! {_=cancel.cancelled()=>return false,_=tokio::time::sleep(wait)=>{}}
            }
        }
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn shared_rate_and_cancel_are_enforced() {
        let limiter = Limiter::new(1000);
        let cancel = CancellationToken::new();
        let start = Instant::now();
        let (a, b) = tokio::join!(limiter.consume(100, &cancel), limiter.consume(100, &cancel));
        assert!(a && b);
        assert!(start.elapsed() >= Duration::from_millis(160));
        limiter.set(1);
        let next = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(10)).await;
            next.cancel()
        });
        assert!(!limiter.consume(100, &cancel).await);
        limiter.set(0);
        assert!(limiter.consume(100, &CancellationToken::new()).await);
    }
}
