# Demo Twin / Live Cues

Approved landing page · 24 December 2026

Make it obvious that a spoken cue leads to a real, visible click in a browser.

[Open the offline design review](index.html) after downloading the folder. Choose a view to inspect it at full size. The images record design intent and the interaction checklist describes the behavior.

[Desktop](desktop.webp) · [Phone](phone.webp) · [Rehearsal](rehearsal.jpg) · [Mobile cue](mobile-cue.jpg) · [Footer](footer.jpg)


![Approved Demo Twin desktop view](desktop.webp)

## Design decisions

The selected design brings the annotated script from Stage Directions together with the listening state from On Air. The stage, the handwritten cursor note and the real orders table are the demonstration. Preserve the sparse layout and the approved cherry and cream palette.

Show the phrase being heard, emphasize its key word, move the cursor to a real control, then check the resulting rows. Keep each line anchored to the result it produced. Full motion uses a 2,350 ms listening beat, 930 ms movement and 720 ms click beat.

A visitor can hold, resume, replay, filter directly and type a sample cue. The footer returns to the rehearsal or opens the cue editor and links to setup and examples.

## Product integration

Provide a public entry separate from the presenter HUD, extension, test fixture and evaluation lab. Preserve the typed action boundary and the precedence of manual control. Link the existing public quickstart and bring-your-own-demo instructions.

## Review checklist

- [ ] Play the three cues in order. Verify Late shows two orders, Ready shows two and All shows five. The cursor must hit the intended control after resizing.
- [ ] Hold mid-cue, resume, use manual filters, type a recognized cue and try an unsupported instruction. Escape closes the editor. Replay and write-a-cue must work from the footer.
- [ ] Keep the demo a local rehearsal. Do not request microphone permissions, claim live listening, send audio, initiate paid sessions or execute arbitrary text.
- [ ] Check the approved desktop and phone views, keyboard focus, reduced motion and narrow layouts down to 320 px. Confirm links work on a fresh load and the console stays clean.

## Source history

The live page is [`packages/landing`](../../../packages/landing). Its entry is `index.html`, and `src/LiveCues.tsx` holds the rehearsal. The original editable study is pinned at commit [`8b8581c`](https://github.com/ChristenJacquottet/demo-twin/tree/8b8581c66b5eb903152c83776efe4ba14a4b0878/docs/brainstorm/landing-page/prototype). Its files moved into the package, so change the page there.

From the repository root:

```sh
pnpm dev:landing       # run with live reload at http://127.0.0.1:4780
pnpm build:landing     # static files in packages/landing/dist
pnpm preview:landing   # serve the build
pnpm check:landing     # verify the build in Chromium, screenshots in .demo-twin/landing
```

The product version differs from the study in three ways. Hold also freezes the cursor in place, a resize keeps the cursor on its control, and a typed line that says not to do something is refused.
The desktop and phone captures are the visual reference. The source study uses independent motion and browser controls where needed. Product navigation, sample generation and final hosting paths belong to the application.
