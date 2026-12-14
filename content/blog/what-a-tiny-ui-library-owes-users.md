---
title: "What a 95-line UI library still owes its users"
description: message-injector is one class that drops success, error and warning boxes into a page. Small as it is, it still owes its users escaping, accessibility, sane packaging and a README that runs. A review of my own npm package.
path: /blog/what-a-tiny-ui-library-owes-users
published: 2024-12-24T12:00:00.000Z
category: open-source
cover: /blog/what-a-tiny-ui-library-owes-users.png
thumbnail: /blog/thumbnails/what-a-tiny-ui-library-owes-users.png
---

<img src="/blog/what-a-tiny-ui-library-owes-users.png" alt="A 95-line UI library: one class that injects message boxes, and the four things it still owes its users, escaping, accessibility, packaging and docs">

The first code sample in my package's README doesn't run. It imports from a package name that isn't the one on npm, and it asks for a named export the file doesn't have:

```js
import { MessageComponent } from 'msginjector';
```

[message-injector](https://github.com/aksharahegde/message-injector) is a tiny library I wrote and published to npm in one day, December 22, 2024. It's one file, `index.js`, 95 lines, no dependencies. You give it a type (success, error or warning), a message and a CSS selector, and it injects a coloured box with a close button that fades in, then fades out after three seconds.

It's the kind of package that feels too small to need care. This post is a review of it, written the way I'd review someone else's: what any UI library owes the people who install it, regardless of size, and where 95 lines fall short.

### Small doesn't mean you can skip escaping

This is the line that matters most:

```js
div.innerHTML = `<strong>${this.icons[this.type]} ${this.type.charAt(0).toUpperCase() + this.type.slice(1)}:</strong> ${this.message}`;
```

`message` goes into `innerHTML` unescaped. The README describes it as "the text content of the message", and a text API invites people to pass text they didn't write: a server error string, a username, a value echoed from a query parameter. With this code, any of those can carry markup, and `<img src=x onerror=...>` runs script. A library whose whole job is "show this string" has turned it into an XSS sink without saying so.

The fix is cheap. Build the label as an element and set the message with `textContent`:

```js
const label = document.createElement('strong');
label.textContent = `${this.icons[this.type]} ${this.type[0].toUpperCase()}${this.type.slice(1)}:`;
div.append(label, ' ', document.createTextNode(this.message));
```

If you really want HTML messages, make that a separate, loudly named option. The default path should be the safe one, because most people never read past the first example.

<img src="/blog/what-a-tiny-ui-library-owes-users-anatomy.svg" alt="Anatomy of one injected message: the message string flows into innerHTML, the box has no role or live region, the close control is a span with no keyboard access or label, a single shared timer handles auto-dismiss, and package.json has no type or exports field">

*One message box, five places where a small library still makes promises.*

### A message nobody hears

The box has no role, no `aria-live`, nothing. A sighted user sees a green box slide in. A screen reader user gets nothing, unless they happen to move focus into the container.

MDN's [live regions guide](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions) is specific about how to fix that, and it's less obvious than adding an attribute. Assistive technology generally announces changes inside a live region that already exists. A region inserted together with its content may not be announced at all. The exception MDN calls out is `role="alert"`, which most browser and screen reader combinations announce even when it's injected.

So the library has two honest options:

- Use `role="alert"` on error messages, which are urgent and worth interrupting for.
- For success and warning, use `role="status"` with `aria-live="polite"`, and tell users in the README to put that on the container in their initial markup. Inject the message into it afterwards. The library can't create a reliable polite region on the fly, so the docs have to ask for one.

The close button has its own problem. It's a `<span>` containing `×` with an `onclick` handler. A span isn't focusable, so keyboard users can't reach it. It has no label, so a screen reader reads out whatever it calls the multiplication sign. A `<button type="button" aria-label="Dismiss">` fixes all three issues and costs nothing.

### Three seconds, and no off switch

Every message auto-dismisses. The default is 3000 ms, and there's no way to opt out. Passing `0` dismisses it straight away. Passing `Infinity` doesn't help either, because browsers convert a non-finite timeout to zero. Three seconds is fine for "Saved". It's too short for an error message someone needs to read twice, and there's no pause when the pointer or focus is on the box.

There's also a quieter bug in how the timer is stored. It lives on the instance as `this.autoDismissTimeout`, and `dismissMessage` clears whatever that currently points to. Call `display()` twice on the same instance, close the first box by hand, and you've cancelled the second box's timer instead of the first. The second message then stays until someone clicks it. Keeping the timer in a local variable, closed over per element, fixes it.

Two more things fall into the same "owed, not optional" bucket:

- **Contrast.** White text on the success green `#4CAF50` comes out at about 2.8:1, and on the error red `#F44336` about 3.7:1. WCAG AA asks for 4.5:1 for normal-size text. The warning yellow with black text is fine at about 17:1.
- **Motion.** The slide-in ignores `prefers-reduced-motion`. A fade alone would be enough for people who've asked for less movement.

### An ES module that doesn't say so

`index.js` ends with `export default MessageComponent`. `package.json` has `"main": "index.js"` and no `"type": "module"`, no `exports` field and no type definitions. By the old rules, that's a CommonJS package containing ES module syntax, and loading it should fail on `export`.

It mostly works today because tooling has grown more forgiving. Bundlers like Vite and webpack read the syntax and don't care. Node added [module syntax detection](https://github.com/nodejs/node/pull/53619), now on by default, which tries an ambiguous `.js` file as CommonJS and retries it as an ES module when it hits `export`. In a fresh project on a current Node release:

```js
import M from 'message-injector';             // works: typeof M === 'function'
import { MessageComponent } from 'message-injector';
// SyntaxError: does not provide an export named 'MessageComponent'
```

That's working by inference, not by declaration. Older Node versions don't do the retry, and TypeScript users get no types at all. Three lines in `package.json` remove the guessing:

```json
{
  "type": "module",
  "exports": { ".": { "types": "./index.d.ts", "default": "./index.js" } },
  "types": "./index.d.ts"
}
```

Plus a five-line `index.d.ts`. For a package this size, that's the whole job.

<img src="/blog/what-a-tiny-ui-library-owes-users-imports.svg" alt="How three ways of loading message-injector resolve: the README's named import from msginjector fails because the package name is wrong; a named import from message-injector fails because there is only a default export; a default import works in bundlers and in Node versions with syntax detection, by inference rather than declaration">

*Only one of the three ways a reader might try works, and it's not the one in the README.*

### README drift is a bug

Back to that first sample. Neither the package name nor the named import matches what was published, and every example below it depends on that one import line.

It's easy to treat docs as separate from code, but for a library the README example is the API most people will use. They copy it, it throws, and they leave. There are no tests in the repo either, since `npm test` is the default stub that exits with an error, so nothing ever ran the README's code. The cheapest test for a package like this is the README itself: paste the usage block into a file and import it from the published package.

### A 1.1 checklist

If I pick this up again, this is the list, in order:

1. `textContent` for the message, with HTML as an explicit opt-in.
2. `role="alert"` for errors, polite status for the rest, and a README section on the container.
3. A real `<button>` with a label for closing.
4. `timeout: null` to disable auto-dismiss, a per-message timer, and pause on hover and focus.
5. Darker success and error colours that pass 4.5:1, and no slide under reduced motion.
6. `type`, `exports` and a `.d.ts` in the package.
7. A README whose first example runs, checked by a test.

None of it makes the library bigger in any way that matters. Most items are a line or two.

A tiny library still makes every promise a big one does. It just has fewer places to hide the ones it breaks.
