---
title: "DropGuard and cleaner terminal restore in Rust TUIs"
description: Rust 1.100 stabilized core::mem::DropGuard. In a ratatui app it makes raw mode and the alternate screen come back on every exit path, including the early returns you forgot about.
path: /blog/dropguard-terminal-restore-in-rust-tuis
published: 2027-03-20T12:00:00.000Z
category: engineering
cover: /blog/dropguard-terminal-restore-in-rust-tuis.png
thumbnail: /blog/thumbnails/dropguard-terminal-restore-in-rust-tuis.png
---

<img src="/blog/dropguard-terminal-restore-in-rust-tuis.png" alt="DropGuard: wrap the terminal so raw mode and the alternate screen are restored on every exit path of a Rust TUI">

If a terminal app exits without cleaning up, your shell is left in a state nobody likes. Keystrokes don't echo, output staircases across the screen, and the error that explains what happened was printed onto a screen that has since vanished. You type `reset` blind and move on.

I went back to the `main` in [man-tui](https://github.com/aksharahegde/manrust), my ratatui app for [browsing man pages](/blog/why-i-built-man-tui), and it has exactly that shape:

```rust
fn main() -> Result<()> {
    enable_raw_mode()?;
    let mut stdout = io::stdout();
    execute!(stdout, EnterAlternateScreen, EnableMouseCapture)?;
    // ...
    let mut app = App::new()?;
    loop {
        terminal.draw(|f| ui::render(f, &app))?;
        // ... app.load_man_page()?; and friends
    }
    app.save_config()?;

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen, DisableMouseCapture)?;
    terminal.show_cursor()?;
    Ok(())
}
```

Setup at the top, teardown at the bottom, and a `?` on nearly every line in between. Each of those is an exit that skips the teardown. If `App::new()` can't find any man pages, or saving the config fails on the way out, the app returns an error and leaves raw mode on.

Rust 1.100 stabilized a small type that fixes this shape without writing a struct: `core::mem::DropGuard`.

### What DropGuard is

The [docs](https://doc.rust-lang.org/stable/core/mem/struct.DropGuard.html) describe it in one line: "Wrap a value and run a closure when dropped." The whole API is three things:

- `DropGuard::new(value, closure)` wraps the value.
- `Deref` and `DerefMut`, so you keep using the value through the guard.
- `DropGuard::dismiss(guard)` hands the value back without running the closure.

The [1.100 release post](https://blog.rust-lang.org/2026/11/12/Rust-1.100.0/) pitches it for "all-or-nothing transaction-like APIs with a rollback": push into a `Vec`, truncate it back on drop if anything fails, and dismiss the guard on success. `dismiss` is an associated function rather than a method on purpose, so it can't collide with methods on the wrapped type that you reach through `DerefMut`.

Terminal restore is the same pattern with no success case. You always want the rollback.

### The ratatui version

If you use `ratatui::init()`, the guard can wrap the terminal itself:

```rust
use std::io;
use std::mem::DropGuard;

use ratatui::DefaultTerminal;
use ratatui::crossterm::event::{self, Event, KeyCode};
use ratatui::widgets::Paragraph;

fn main() -> io::Result<()> {
    let terminal = ratatui::init();
    let mut terminal = DropGuard::new(terminal, |_| ratatui::restore());

    let config = load_config()?; // early return: the guard still restores
    run(&mut terminal, &config)
}

fn load_config() -> io::Result<String> {
    // read a file, parse flags, anything that can fail
    Ok("press q to quit".into())
}

fn run(terminal: &mut DefaultTerminal, text: &str) -> io::Result<()> {
    loop {
        terminal.draw(|frame| frame.render_widget(Paragraph::new(text), frame.area()))?;
        if let Event::Key(key) = event::read()? {
            if key.code == KeyCode::Char('q') {
                return Ok(());
            }
        }
    }
}
```

Because of `DerefMut`, `&mut terminal` coerces to `&mut DefaultTerminal`, so `run` doesn't need to know a guard exists. `ratatui::restore()` disables raw mode and leaves the alternate screen. Its [docs](https://docs.rs/ratatui/latest/ratatui/fn.restore.html) say that if either step fails, the error is printed to stderr and ignored, which is what you want from code running inside a destructor.

The order on the way out is also right. When `main` returns an `Err`, locals are dropped first and the error is printed after. You can see it by recording the failing path with `script` and reading the raw bytes (this is the macOS form; on Linux it's `script -qc "<cmd>" out.txt`):

```bash
script -q out.txt ./target/debug/app --fail
cat -v out.txt
```

The leave-alternate-screen sequence, `^[[?1049l`, comes before `Error: ...`, so the message lands on your normal screen where you can read it.

<img src="/blog/dropguard-terminal-restore-in-rust-tuis-paths.svg" alt="Exit paths from a TUI main: normal return, early return through the question mark operator, and unwinding panic all drop the guard and restore the terminal; process exit and panic equals abort skip destructors, so the guard never runs">

*Every path that runs destructors restores the terminal. Two paths don't run destructors at all.*

### Without ratatui::init

man-tui sets the terminal up by hand with crossterm, because it also turns on mouse capture. The guard doesn't need to own anything there, so it wraps `()`:

```rust
fn main() -> Result<()> {
    enable_raw_mode()?;
    let _restore = DropGuard::new((), |()| {
        let _ = execute!(io::stdout(), LeaveAlternateScreen, DisableMouseCapture, Show);
        let _ = disable_raw_mode();
    });
    execute!(io::stdout(), EnterAlternateScreen, EnableMouseCapture)?;
    let mut terminal = Terminal::new(CrosstermBackend::new(io::stdout()))?;

    // App::new()?, terminal.draw(...)?, save_config()? can all bail now.
    Ok(())
}
```

Two details matter here.

The guard goes right after `enable_raw_mode()`, before entering the alternate screen. If `EnterAlternateScreen` fails, raw mode is already on and still needs undoing. Leaving an alternate screen you never entered is harmless.

And every step inside the closure ignores its own error. If leaving the alternate screen fails, you still want raw mode turned off, so one failure can't be allowed to skip the next step.

This compiles against ratatui 0.30 and crossterm on Rust 1.100. The same `--fail` test under `script` shows the alternate screen, mouse capture and cursor all restored before the error prints.

### The `let _` trap

This one is easy to write and silently wrong:

```rust
let _ = DropGuard::new((), |()| restore());
```

`let _ = ...` doesn't bind anything, so the guard is dropped at the end of that statement. The restore runs immediately, before you've entered the alternate screen. Capturing the output of that version shows leave-alternate-screen first, then enter, and then nothing. The app exits stuck in the alternate screen with raw mode off at the wrong time.

Name it `_restore`, or `_guard`, or anything that starts with an underscore and has more after it. A leading underscore suppresses the unused-variable warning but still keeps the value alive until the end of the scope.

### What it doesn't cover

`DropGuard` is a destructor, so it only runs when destructors run.

**`std::process::exit`** ends the process without unwinding, so nothing on the stack is dropped. If you call it from deep inside the app to quit, the guard never runs. Return from `main` instead, or restore by hand right before exiting.

**`panic = "abort"`** in your profile has the same effect for panics.

**Unwinding panics** do drop the guard, but too late. The panic hook prints the message before unwinding starts, so it's written onto the alternate screen while raw mode is still on, and then the guard switches back to the main screen and the message is gone. The same `script` capture shows it: the panic text sits between `?1049h` and `?1049l`.

That's why `ratatui::init()` installs a panic hook that restores the terminal first. With init plus the guard, a panic restores in the hook, prints the message on the normal screen, and then the guard calls `restore()` a second time during unwinding. In the capture that second call only adds one more leave sequence, which does nothing. If you set the terminal up by hand like man-tui does, you need your own hook for this. The guard doesn't replace it.

<img src="/blog/dropguard-terminal-restore-in-rust-tuis-panic.svg" alt="Panic ordering. Without a hook: the panic message prints on the alternate screen, then unwinding drops the guard, which leaves the alternate screen and the message disappears. With ratatui::init's hook: the hook restores first, the message prints on the normal screen, and the guard's second restore during unwinding is harmless">

*The guard covers returns. The panic hook covers the message.*

### Versus writing a Drop impl

None of this was impossible before. A three-line struct with a `Drop` impl does the same job, and the `scopeguard` crate has offered this pattern for years. `DropGuard` is that, in the standard library. No dependency, no one-off type, and the cleanup sits next to the setup it undoes.

The cost is a minimum Rust version of 1.100. For man-tui that's fine. It ships as a binary, so the only toolchain that matters is the one building the wheels. A library would have to think harder about raising its MSRV for this.

### What's left

I haven't changed man-tui yet. The fix is the `()` guard above plus a panic hook, and moving `save_config()` so a failed save reports an error instead of skipping cleanup. The snippets here were compiled and run in a scratch project, not in man-tui itself.

The terminal was always going to be restored at the end of `main`. Now the end of `main` is wherever it actually ends.
