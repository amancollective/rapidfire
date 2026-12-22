# Contributing to Rapidfire

Thanks for helping. Rapidfire calls real people in your company's name. Changes that keep it inside calling rules (calling hours, the do-not-call list, identifying the caller and keeping abandoned calls low) are the easiest to accept; changes that make it call more aggressively are the hardest.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Rapidfire uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # sessions, abandoned calls, calling hours, voicemail drop and the server
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, rep sign-in links and the requests Twilio makes about each call. |
| `src/core.js` | Reps, call lists, the do-not-call list, sessions and the rules for who is dialed, and the dashboard's routes. |
| `src/twilio.js` | Making and changing calls through Twilio's API, and checking that Twilio's requests are real. |
| `src/sim.js` | A made-up company and a pretend phone line, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Inside the rules.** Calling hours, the do-not-call list, the message for calls answered while every rep is busy and the abandoned-call cap stay on. Don't add ways around them.
- **People first.** Whoever answers gets a rep, or hears who called and how to opt out.
- **Honest about what it does.** Rapidfire doesn't scrub national do-not-call registries or decide what's legal where you are. The README says so.
- **No dependencies.** Rapidfire uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
