// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
//! One Chat per chat folder.
//!
//! Every window saves its whole list of chats, so two at once undid each
//! other's. The first launch holds a lock on the folder for as long as it runs;
//! a later one asks it to come to the front, and leaves.
//!
//! The lock is the operating system's, so a crash releases it. It belongs to
//! the folder, not the app: a test run with its own folder is not a second Chat.

use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub enum Claim {
    /// This is the only Chat on the folder while the value is held.
    First(Holder),
    /// Another Chat has the folder and has come to the front.
    Shown,
}

/// The lock, kept open. `None` where the folder cannot be locked (some network
/// drives): Chat still starts, as it did before there was a lock.
pub struct Holder {
    lock: Option<File>,
    port_file: PathBuf,
}

/// Take `dir`, or show the Chat that has it. A Chat that is closing has no
/// window left to show, so this waits for its lock; after `patience` it starts anyway.
pub fn claim(dir: &Path, patience: Duration) -> Claim {
    // Beside the lock, not in it: on Windows a locked file cannot be read.
    let port_file = dir.join("instance.port");
    let started = Instant::now();
    let Ok(lock) = OpenOptions::new().create(true).truncate(false).read(true).write(true).open(dir.join("instance.lock")) else {
        return Claim::First(Holder { lock: None, port_file });
    };
    loop {
        match lock.try_lock() {
            Ok(()) => {
                let _ = std::fs::remove_file(&port_file);
                return Claim::First(Holder { lock: Some(lock), port_file });
            }
            Err(TryLockError::WouldBlock) if started.elapsed() < patience => {
                if ask_to_show(&port_file) {
                    return Claim::Shown;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return Claim::First(Holder { lock: None, port_file }),
        }
    }
}

impl Holder {
    /// Answer later launches. `show` brings the window forward and says whether there was one.
    pub fn listen(&self, show: impl Fn() -> bool + Send + 'static) -> std::io::Result<()> {
        if self.lock.is_none() {
            return Ok(());
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        std::fs::write(&self.port_file, listener.local_addr()?.port().to_string())?;
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let _ = stream.write_all(&[u8::from(show())]);
            }
        });
        Ok(())
    }
}

/// True when the running Chat answered that its window is in front.
fn ask_to_show(port_file: &Path) -> bool {
    let Some(port) = std::fs::read_to_string(port_file).ok().and_then(|text| text.trim().parse::<u16>().ok()) else {
        return false;
    };
    let wait = Duration::from_secs(1);
    let Ok(mut stream) = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), wait) else {
        return false;
    };
    let mut answer = [0u8; 1];
    stream.set_read_timeout(Some(wait)).is_ok() && stream.read_exact(&mut answer).is_ok() && answer[0] == 1
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    const SHORT: Duration = Duration::from_millis(300);

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rigmatch-chat-instance-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn first(claim: Claim) -> Holder {
        match claim {
            Claim::First(holder) => holder,
            Claim::Shown => panic!("expected to be the first"),
        }
    }

    #[test]
    fn a_second_launch_shows_the_first_and_does_not_start() {
        let dir = scratch("second");
        let holder = first(claim(&dir, SHORT));
        let shown = Arc::new(AtomicUsize::new(0));
        let count = shown.clone();
        holder.listen(move || { count.fetch_add(1, Ordering::SeqCst); true }).unwrap();
        assert!(matches!(claim(&dir, SHORT), Claim::Shown));
        assert!(matches!(claim(&dir, SHORT), Claim::Shown));
        assert_eq!(shown.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn a_launch_while_the_first_is_closing_waits_for_it() {
        let dir = scratch("closing");
        let holder = first(claim(&dir, SHORT));
        holder.listen(|| false).unwrap();
        let closing = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            drop(holder);
        });
        let next = first(claim(&dir, Duration::from_secs(10)));
        assert!(next.lock.is_some(), "it has the lock, not just out of patience");
        closing.join().unwrap();
    }

    #[test]
    fn another_folder_is_another_chat() {
        let _one = first(claim(&scratch("one"), SHORT));
        assert!(first(claim(&scratch("two"), SHORT)).lock.is_some());
    }

    #[test]
    fn a_folder_that_cannot_be_locked_does_not_stop_chat() {
        let missing = scratch("missing").join("not-there");
        assert!(first(claim(&missing, SHORT)).lock.is_none());
    }
}
