//! What a board's widgets reported (spec 348): a short buffer of log lines and at most one error for
//! each placement, in memory only, and the followers told of each change. All of it lies under the
//! relay's one lock over its boards, so applies, releases, pushes, reports and follows have one
//! order. Nothing here logs a line's text or an error's detail.

use std::collections::{BTreeMap, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use panelator_wire::{LogLevel, LogLine, WidgetError, WidgetErrorKind, WidgetLogs};
use tokio::sync::{Notify, watch};
use tokio::time::{Instant, sleep_until};

use crate::service::{BoardKey, Relay};

/// The most log lines kept for a board.
pub const MAX_KEPT_LINES: usize = 200;
/// The most followers open on a board at once.
pub const MAX_FOLLOWERS: usize = 16;
/// The most events that wait for a follower; one more drops them for the whole state.
pub const MAX_WAITING: usize = 64;

/// A widget that has failed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ErrorReport {
    /// The placement's id.
    pub placement: String,
    /// What failed.
    pub error: WidgetErrorKind,
    /// The firmware's own word for the cause.
    pub detail: String,
    /// When it arrived, in milliseconds since the Unix epoch.
    pub reported_at_ms: u64,
}

/// One kept log line.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LineReport {
    /// The placement's id.
    pub placement: String,
    /// The line's level.
    pub level: LogLevel,
    /// The line.
    pub text: String,
    /// When it arrived, in milliseconds since the Unix epoch.
    pub received_at_ms: u64,
}

/// What the relay holds of a board's reports.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Reports {
    /// The errors, ordered by placement id in byte order.
    pub errors: Vec<ErrorReport>,
    /// The lines, oldest first.
    pub logs: Vec<LineReport>,
}

/// A change a follower is told of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    /// The whole state: a follower's first, and in place of what it was too slow for.
    Reports(Reports),
    /// Lines just added, oldest first.
    Lines(Vec<LineReport>),
    /// All of the board's errors now.
    Errors(Vec<ErrorReport>),
}

/// What [`Follower::next`] yields.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Next {
    /// A change.
    Change(Change),
    /// Nothing happened for the keep-alive interval.
    Idle,
}

/// [`MAX_FOLLOWERS`] followers are open on the board.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TooManyFollowers;

/// The screen a board was last sent on its open connection.
#[derive(Debug)]
pub(crate) struct Screen {
    /// The SHA-256 of the config push frame, 64 lower-case hex digits.
    pub(crate) digest: String,
    /// The ids of its placements.
    pub(crate) placements: Vec<String>,
}

impl Screen {
    pub(crate) fn has(&self, placement: &str) -> bool {
        self.placements.iter().any(|p| p == placement)
    }
}

struct Kept {
    report: ErrorReport,
    /// The digest of the screen it was reported for.
    screen: String,
}

struct Waiting {
    id: u64,
    opened: Instant,
    queue: VecDeque<Change>,
    /// The next event is the whole state; changes are not queued meanwhile, it will hold them.
    resync: bool,
    notify: Arc<Notify>,
}

/// One board's reports and followers.
#[derive(Default)]
pub(crate) struct Record {
    lines: VecDeque<LineReport>,
    errors: BTreeMap<String, Kept>,
    followers: Vec<Waiting>,
}

impl Record {
    fn publish(&mut self, change: &Change) {
        for f in &mut self.followers {
            if f.resync {
                continue;
            }
            if f.queue.len() >= MAX_WAITING {
                f.queue.clear();
                f.resync = true;
            } else {
                f.queue.push_back(change.clone());
            }
            f.notify.notify_one();
        }
    }

    fn errors(&self) -> Vec<ErrorReport> {
        self.errors.values().map(|k| k.report.clone()).collect()
    }

    /// Removes the lines that arrived `retention` or longer before `now_ms`; every line is looked
    /// at, since a wall clock can step back.
    fn expire(&mut self, now_ms: u64, retention: Duration) {
        let retention = u64::try_from(retention.as_millis()).unwrap_or(u64::MAX);
        self.lines
            .retain(|l| now_ms.saturating_sub(l.received_at_ms) < retention);
    }

    fn state(&mut self, now_ms: u64, retention: Duration) -> Reports {
        self.expire(now_ms, retention);
        Reports {
            errors: self.errors(),
            logs: self.lines.iter().cloned().collect(),
        }
    }

    /// Adds the lines of `logs` whose placement `screen` has; says how many it lacks.
    pub(crate) fn add_lines(&mut self, screen: &Screen, logs: WidgetLogs, now_ms: u64) -> usize {
        let total = logs.lines.len();
        let added: Vec<LineReport> = logs
            .lines
            .into_iter()
            .filter(|l| screen.has(&l.placement))
            .map(
                |LogLine {
                     placement,
                     level,
                     text,
                 }| LineReport {
                    placement,
                    level,
                    text,
                    received_at_ms: now_ms,
                },
            )
            .collect();
        let lacking = total - added.len();
        if !added.is_empty() {
            self.lines.extend(added.iter().cloned());
            let over = self.lines.len().saturating_sub(MAX_KEPT_LINES);
            self.lines.drain(..over);
            self.publish(&Change::Lines(added));
        }
        lacking
    }

    /// Keeps `error` for its placement; a repeat of the same error and detail changes nothing.
    pub(crate) fn add_error(&mut self, error: WidgetError, now_ms: u64) {
        let same = self
            .errors
            .get(&error.placement)
            .is_some_and(|k| k.report.error == error.error && k.report.detail == error.detail);
        if same {
            return;
        }
        self.errors.insert(
            error.placement.clone(),
            Kept {
                report: ErrorReport {
                    placement: error.placement,
                    error: error.error,
                    detail: error.detail,
                    reported_at_ms: now_ms,
                },
                screen: error.screen,
            },
        );
        self.publish(&Change::Errors(self.errors()));
    }

    /// Removes the errors of every screen but the one of `digest`, or all of them when `None`.
    pub(crate) fn clear_errors(&mut self, digest: Option<&str>) {
        let before = self.errors.len();
        self.errors
            .retain(|_, k| digest.is_some_and(|d| d == k.screen));
        if self.errors.len() != before {
            self.publish(&Change::Errors(self.errors()));
        }
    }

    /// Wakes every follower, for a record about to be removed: each then finds itself gone.
    pub(crate) fn end_followers(&self) {
        for f in &self.followers {
            f.notify.notify_one();
        }
    }

    fn drop_old_followers(&mut self, lifetime: Duration) {
        self.followers.retain(|f| {
            let open = f.opened.elapsed() < lifetime;
            if !open {
                f.notify.notify_one();
            }
            open
        });
    }

    fn is_empty(&self) -> bool {
        self.lines.is_empty() && self.errors.is_empty() && self.followers.is_empty()
    }
}

/// An open follow of one board's reports. Dropping it frees its place.
pub struct Follower {
    relay: Relay,
    key: BoardKey,
    id: u64,
    ends: Instant,
    notify: Arc<Notify>,
    stop: watch::Receiver<bool>,
}

enum Ready {
    Change(Change),
    Ended,
    Nothing,
}

impl Follower {
    fn ready(&self) -> Ready {
        if *self.stop.borrow() || Instant::now() >= self.ends {
            return Ready::Ended;
        }
        let retention = self.relay.config().report_retention;
        let mut boards = self.relay.boards();
        let now = self.relay.now_ms();
        let Some(record) = boards.reports.get_mut(&self.key) else {
            return Ready::Ended;
        };
        let Some(i) = record.followers.iter().position(|f| f.id == self.id) else {
            return Ready::Ended;
        };
        if record.followers[i].resync {
            record.followers[i].resync = false;
            return Ready::Change(Change::Reports(record.state(now, retention)));
        }
        match record.followers[i].queue.pop_front() {
            Some(change) => Ready::Change(change),
            None => Ready::Nothing,
        }
    }

    /// The next change, or [`Next::Idle`] after the keep-alive interval without one; `None` when
    /// the follow has ended: its lifetime passed, the board was released or the relay is stopping.
    /// What still waits then is not given.
    pub async fn next(&mut self) -> Option<Next> {
        let idle = Instant::now() + self.relay.config().stream_keep_alive;
        loop {
            match self.ready() {
                Ready::Change(change) => return Some(Next::Change(change)),
                Ready::Ended => return None,
                Ready::Nothing => {}
            }
            tokio::select! {
                () = self.notify.notified() => {}
                () = sleep_until(self.ends) => return None,
                () = sleep_until(idle) => return Some(Next::Idle),
                _ = self.stop.wait_for(|s| *s) => return None,
            }
        }
    }
}

impl Drop for Follower {
    fn drop(&mut self) {
        if let Some(record) = self.relay.boards().reports.get_mut(&self.key) {
            record.followers.retain(|f| f.id != self.id);
        }
    }
}

impl Relay {
    /// The errors and recent lines of the board of `key`, empty when there are none.
    #[must_use]
    pub fn reports(&self, key: &BoardKey) -> Reports {
        let retention = self.config().report_retention;
        let mut boards = self.boards();
        let now = self.now_ms();
        boards
            .reports
            .get_mut(key)
            .map_or_else(Reports::default, |r| r.state(now, retention))
    }

    /// Follows the reports of the board of `key`: the follower first yields the state, then every
    /// change after it.
    ///
    /// # Errors
    /// [`TooManyFollowers`] when [`MAX_FOLLOWERS`] are open on the board.
    pub fn follow(&self, key: &BoardKey) -> Result<Follower, TooManyFollowers> {
        let lifetime = self.config().stream_lifetime;
        let id = self.fresh_id();
        let notify = Arc::new(Notify::new());
        let opened = Instant::now();
        let mut boards = self.boards();
        let record = boards.reports.entry(*key).or_default();
        record.drop_old_followers(lifetime);
        if record.followers.len() >= MAX_FOLLOWERS {
            return Err(TooManyFollowers);
        }
        record.followers.push(Waiting {
            id,
            opened,
            queue: VecDeque::new(),
            resync: true,
            notify: notify.clone(),
        });
        drop(boards);
        Ok(Follower {
            relay: self.clone(),
            key: *key,
            id,
            ends: opened + lifetime,
            notify,
            stop: self.stopping(),
        })
    }

    /// Removes from memory the lines and followers past their time, and boards with nothing left.
    /// The server calls it each minute.
    pub fn sweep_reports(&self) {
        let cfg = self.config();
        let mut boards = self.boards();
        let now = self.now_ms();
        boards.reports.retain(|_, r| {
            r.expire(now, cfg.report_retention);
            r.drop_old_followers(cfg.stream_lifetime);
            !r.is_empty()
        });
    }

    /// How many lines are in memory for `key`, expired ones included.
    #[cfg(test)]
    pub(crate) fn lines_in_memory(&self, key: &BoardKey) -> Option<usize> {
        self.boards().reports.get(key).map(|r| r.lines.len())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;
    use crate::service::{BoardStore, BoxFuture, RelayConfig, StoreError, Welcome, Zone};

    struct NoStore;

    impl BoardStore for NoStore {
        fn hello<'a>(
            &'a self,
            _: &'a BoardKey,
            _: &'a panelator_wire::Hello,
        ) -> BoxFuture<'a, Result<Welcome, StoreError>> {
            unimplemented!()
        }
        fn reset_sent<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>> {
            unimplemented!()
        }
        fn zone<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
            unimplemented!()
        }
        fn applied<'a>(
            &'a self,
            _: &'a BoardKey,
        ) -> BoxFuture<'a, Result<Option<crate::service::Applied>, StoreError>> {
            unimplemented!()
        }
        fn read_frames<'a>(
            &'a self,
            _: &'a BoardKey,
            _: &'a str,
            _: u64,
            _: usize,
        ) -> BoxFuture<'a, Result<Vec<u8>, StoreError>> {
            unimplemented!()
        }
    }

    fn screen() -> Screen {
        Screen {
            digest: String::new(),
            placements: vec!["p".into()],
        }
    }

    fn one_line(text: &str) -> WidgetLogs {
        WidgetLogs {
            screen: String::new(),
            lines: vec![LogLine {
                placement: "p".into(),
                level: LogLevel::Info,
                text: text.into(),
            }],
        }
    }

    fn add(relay: &Relay, key: BoardKey, text: &str) {
        relay
            .boards()
            .reports
            .entry(key)
            .or_default()
            .add_lines(&screen(), one_line(text), 1000);
    }

    #[tokio::test]
    async fn a_slow_follower_is_given_the_state_in_place_of_what_waited() {
        let relay = Relay::with_clock(Arc::new(NoStore), RelayConfig::default(), Arc::new(|| 1000));
        let key = [5; 65];
        let mut slow = relay.follow(&key).unwrap();
        let mut read = relay.follow(&key).unwrap();
        for f in [&mut slow, &mut read] {
            assert_eq!(
                f.next().await,
                Some(Next::Change(Change::Reports(Reports::default())))
            );
        }
        for i in 0..MAX_WAITING {
            add(&relay, key, &i.to_string());
        }
        // 64 wait: each is given.
        for i in 0..MAX_WAITING {
            let Some(Next::Change(Change::Lines(lines))) = slow.next().await else {
                panic!("expected lines");
            };
            assert_eq!(lines[0].text, i.to_string());
        }
        for i in 0..=MAX_WAITING {
            add(&relay, key, &format!("more {i}"));
        }
        add(&relay, key, "last");
        let Some(Next::Change(Change::Reports(state))) = slow.next().await else {
            panic!("expected the state");
        };
        assert_eq!(state.logs.len(), 2 * MAX_WAITING + 2);
        assert_eq!(state.logs.last().unwrap().text, "last");
        add(&relay, key, "after");
        let Some(Next::Change(Change::Lines(lines))) = slow.next().await else {
            panic!("expected lines");
        };
        assert_eq!(lines[0].text, "after");
    }

    #[test]
    fn the_sweep_takes_expired_lines_out_of_memory() {
        let now = Arc::new(AtomicU64::new(1000));
        let clock = now.clone();
        let relay = Relay::with_clock(
            Arc::new(NoStore),
            RelayConfig::default(),
            Arc::new(move || clock.load(Ordering::SeqCst)),
        );
        let key = [4; 65];
        add(&relay, key, "t");
        now.store(1000 + 3_599_999, Ordering::SeqCst);
        relay.sweep_reports();
        assert_eq!(relay.lines_in_memory(&key), Some(1));
        now.store(1000 + 3_600_000, Ordering::SeqCst);
        relay.sweep_reports();
        assert_eq!(relay.lines_in_memory(&key), None);
    }
}
