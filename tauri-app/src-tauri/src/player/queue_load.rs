use std::sync::Mutex;
use tokio_util::sync::CancellationToken;

pub(super) enum Move {
    To(usize),
    Next,
    Previous,
}

#[derive(Clone)]
pub(super) struct Load {
    pub(super) index: usize,
    pub(super) automatic: bool,
    pub(super) cancel: CancellationToken,
}

struct Selection {
    pending: bool,
    load: Load,
}

/// Playlist intent can change while the mpv thread is waiting for a provider.
pub(super) struct QueueLoads {
    session: CancellationToken,
    length: usize,
    selection: Mutex<Selection>,
}

impl QueueLoads {
    pub(super) fn new(session: CancellationToken, index: usize, length: usize) -> Self {
        Self {
            length,
            selection: Mutex::new(Selection {
                pending: true,
                load: Load { index, automatic: false, cancel: session.child_token() },
            }),
            session,
        }
    }

    fn replace(&self, selection: &mut Selection, index: usize, automatic: bool) {
        selection.load.cancel.cancel();
        selection.load = Load { index, automatic, cancel: self.session.child_token() };
        selection.pending = true;
    }

    pub(super) fn select(&self, direction: Move) {
        let mut selection = self.selection.lock().unwrap();
        let current = selection.load.index;
        let index = match direction {
            Move::To(index) => index.min(self.length - 1),
            Move::Next => current.saturating_add(1).min(self.length - 1),
            Move::Previous => current.saturating_sub(1),
        };
        if index != current {
            self.replace(&mut selection, index, false);
        }
    }

    pub(super) fn advance(&self, index: usize, finished: &CancellationToken) {
        let mut selection = self.selection.lock().unwrap();
        if !finished.is_cancelled() {
            self.replace(&mut selection, index, true);
        }
    }

    pub(super) fn take(&self) -> Option<Load> {
        let mut selection = self.selection.lock().unwrap();
        if !selection.pending {
            return None;
        }
        selection.pending = false;
        Some(selection.load.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::source_or_stop;

    #[test]
    fn repeated_directional_requests_use_the_pending_index_and_stop_at_the_bounds() {
        let queue = QueueLoads::new(CancellationToken::new(), 0, 3);
        let first = queue.take().unwrap();
        queue.select(Move::Previous);
        assert!(queue.take().is_none());
        assert!(!first.cancel.is_cancelled());
        queue.select(Move::Next);
        queue.select(Move::Next);
        queue.select(Move::Next);
        let last = queue.take().unwrap();
        assert_eq!(last.index, 2);
        queue.select(Move::Next);
        assert!(!last.cancel.is_cancelled());
        queue.select(Move::Previous);
        assert_eq!(queue.take().unwrap().index, 1);
    }

    #[tokio::test]
    async fn replacement_interrupts_the_active_resolution_and_uses_the_latest_intent() {
        let session = CancellationToken::new();
        let queue = QueueLoads::new(session.clone(), 0, 5);
        let first = queue.take().unwrap();
        let (started, ready) = tokio::sync::oneshot::channel();
        let cancel = first.cancel.clone();
        let waiting = tokio::spawn(async move {
            source_or_stop(&cancel, async {
                started.send(()).unwrap();
                std::future::pending::<Result<(), _>>().await
            }).await
        });
        ready.await.unwrap();

        queue.select(Move::Next);
        queue.select(Move::Next);
        queue.select(Move::Previous);
        queue.select(Move::To(4));
        queue.advance(1, &first.cancel);
        let error = tokio::time::timeout(std::time::Duration::from_secs(1), waiting)
            .await.unwrap().unwrap().unwrap_err();
        assert_eq!(error.code, "PLAYER_STOPPED");
        let next = queue.take().unwrap();
        assert_eq!(next.index, 4);
        assert!(!next.automatic);
        assert!(!next.cancel.is_cancelled());
        assert!(!session.is_cancelled());
        assert!(queue.take().is_none());

        queue.advance(0, &next.cancel);
        let restart = queue.take().unwrap();
        assert_eq!(restart.index, 0);
        assert!(restart.automatic);
        session.cancel();
        assert!(restart.cancel.is_cancelled());
    }
}
