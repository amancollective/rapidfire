<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/rapidfire-logo-on-light.svg">
    <img src="assets/brand/rapidfire-logo.svg" alt="Rapidfire" width="300">
  </picture>
</p>

<p align="center"><b>More conversations per hour, less time listening to ringing.</b><br>Rapidfire is a parallel dialer for outbound sales teams of 2 to 20 reps. It dials several people at once and connects your rep to the first who answers, with voicemail drop, notes to your CRM, team stats, calling hours, a do-not-call list and a cap on abandoned calls. It uses your own Twilio account. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/rapidfire/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#calling-rules">Calling rules</a> ·
  <a href="#twilio">Twilio</a>
</p>

![Rapidfire's calling screen for Alex Kim at a made-up company. Three lines were dialed: one was busy, one was hung up because someone else answered first, and Priya Nair at Lumen Dental picked up. Her call has been going for 1 minute 12 seconds, with notes, buttons to leave a voicemail or hang up, and choices for what happened.](docs/example.png)

## What it does

Most calls ring out or go to voicemail. A rep can spend an hour dialing and get only a handful of conversations. Rapidfire takes the waiting out:

1. **Dials in parallel.** A rep starts a session: Rapidfire rings their phone, and they stay on the line. Then it dials one to five people from the list at once (you set the most). The first person to pick up is connected to the rep, and the other lines are hung up.
2. **Voicemail drop.** Twilio's answering machine detection runs in the background. When it hears voicemail, the rep sees it, waits for the beep and presses **Leave voicemail**: Twilio reads your saved message while the next people are already being dialed.
3. **Notes and outcomes.** During the call the rep sees who it is, their company, past notes and how often they've been called. After it, they choose what happened (meeting booked, call back later, not interested and so on) and the next lines start dialing. **Call back later** brings the person back at the time chosen.
4. **Your CRM.** Each saved call goes to your webhook as JSON, with the outcome, notes, length and recording link. Connect it to HubSpot, Salesforce, Pipedrive or anything else with Zapier, Make or your own code. Call lists come in as CSV files exported from your CRM.
5. **Team stats.** Dials, conversations, meetings booked, voicemails and minutes talking for each rep over the last 7 days, and every call with its recording under **Calls**.
6. **Reps sign in with their own link**, and only see the calling screen, call lists, their calls and the team's stats. Settings, the do-not-call list and adding reps are the owner's.

**Tested how.** Sessions, the first answer getting the rep, hanging up the other lines, the message for calls answered while the rep is busy, opting out, the abandoned-call cap, calling hours and time zones, retries, voicemail drop, the webhook, rep permissions, Twilio's request signatures and the TwiML Rapidfire answers with are tested in [test/](test/), against a pretend phone line. The Twilio requests follow Twilio's documentation for calls, conferences and answering machine detection. **It hasn't been run against a real Twilio account or phone yet.** Start with a list of your own team's phones, and please [open an issue](https://github.com/amancollective/rapidfire/issues) with what you find.

[Try the demo](https://amancollective.github.io/rapidfire/app/). It runs the real code in your browser, with a made-up company, four reps and a call list. A pretend phone line answers the way people do: most ring out, some go to voicemail, a few pick up. Nobody is called.

## Calling rules

Rapidfire calls real people in your company's name, and parallel dialers are covered by telemarketing rules in many places. In the US, for example, the FCC's rules (47 CFR 64.1200) set calling hours, a do-not-call list, a minimum ringing time and a limit on calls answered when no rep is free. Rapidfire is built around them:

| What | How Rapidfire handles it |
| --- | --- |
| **Calling hours** | It only dials people inside your hours (9 AM to 8 PM by default, weekends off) in their own time zone: the one in your list, or the list's. |
| **Do not call** | Numbers on your do-not-call list are never dialed. People are added when they press 9 on the message below, or when a rep saves "Asked not to be called". |
| **Ringing time** | Each line rings for 25 seconds by default, and never less than 15. |
| **Calls answered while the rep is busy** | If a second person answers before Rapidfire can hang up their line, they hear straight away that it's a sales call from your company, your callback number, and that they can press 9 to stop calls. You can't start a session without a callback number. |
| **Abandoned-call cap** | For each list, Rapidfire counts those calls against all answered calls over 30 days. Once a list has 10 answered calls, if that share is 3 percent or more (or the lower limit you set), the list is dialed one line at a time, where no one answers without a rep, until it's back under. |
| **Tries** | Each person is called at most 3 times by default, at least 4 hours apart. |
| **Recording** | Off by default. When on, the person hears your announcement first. Some places need everyone on the call to agree. |

**What Rapidfire doesn't do.** It doesn't check national do-not-call registries (scrub your lists before you load them), it doesn't know whether you have the consent your rules need to call a mobile number with a dialer like this, and it doesn't decide what's allowed in your country or state. Answering machine detection takes a few seconds and isn't perfect, so voicemail is left only when a rep presses the button. **Check the rules where you and the people you call are, with a lawyer if you're unsure.** Nothing here is legal advice.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Rapidfire has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/rapidfire.git
cd rapidfire
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer. Twilio needs to reach Rapidfire over the internet before it can make calls.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `RAPIDFIRE_PUBLIC_URL` to the address Render gives you (or your own domain). Your lists and calls are kept on a disk, which needs one of Render's paid plans. Sign in with the `RAPIDFIRE_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t rapidfire .
docker run -d -p 8080:8080 -v rapidfire-data:/data \
  -e RAPIDFIRE_PASSWORD='choose-a-long-password' \
  -e RAPIDFIRE_PUBLIC_URL='https://dial.yourcompany.com' \
  rapidfire
```

Put it on `https` behind your usual proxy (set `RAPIDFIRE_TRUST_PROXY=1` if the proxy is on another machine).

## Twilio

1. Make a [Twilio](https://www.twilio.com) account and buy a number to call from. In the US and Canada, register it for business calling (such as with SHAKEN/STIR and Twilio's Trust Hub) so your calls aren't labelled as spam.
2. Under **Voice geographic permissions** in Twilio, turn on the countries you'll call.
3. In Rapidfire, under **Settings**, enter your account SID, auth token and number, your company name and your callback number.

Your number needs no webhook. For each call, Rapidfire tells Twilio where to report back, at `RAPIDFIRE_PUBLIC_URL/twilio/`, and turns away any request that isn't signed by your Twilio account. Twilio charges for each call, each minute and answering machine detection, on your own account.

**How a session works.** Rapidfire calls the rep's phone and puts them in a Twilio conference of their own. It then starts calls to the next people on the list, with answering machine detection running in the background. When someone answers, Twilio asks Rapidfire what to do: the first one joins the rep's conference, and Rapidfire hangs up the other lines. When the call ends, the rep saves what happened and the next calls start.

## Adding reps and lists

Under **Team**, add each rep with the phone Rapidfire should ring for them, and send them their **sign-in link**. Anyone with the link can sign in as that rep, so send it only to them; **Make a new link** stops the old one and signs them out. Untick **Can call** to stop a rep.

Under **Call lists**, add a CSV exported from your CRM. Rapidfire reads `phone` (or `mobile`), `name` (or `first name` and `last name`), `company`, `title`, `timezone` and `notes`. Numbers need their country code, except 10-digit North American numbers. Numbers on your do-not-call list come in marked as such.

## Settings

| Setting | What it does |
| --- | --- |
| `RAPIDFIRE_PASSWORD` | The owner's dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Rapidfire runs on. |
| `RAPIDFIRE_PUBLIC_URL` | The `https` address of Rapidfire, exactly as Twilio calls it. Needed to make calls. |
| `RAPIDFIRE_SECRET` | Optional. Encrypts the Twilio token and signs sign-ins. Set a long random value; without it Rapidfire makes one and keeps it in the data folder. |
| `RAPIDFIRE_DATA_DIR` | Where everything is kept. Default `./data`. |
| `RAPIDFIRE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Calling hours, lines, tries, the abandoned-call limit, recording, the voicemail message, the webhook and Twilio are set under **Settings** in the dashboard.

**What's kept.** In the data folder, `rapidfire.json` holds your reps, lists, the do-not-call list and every call with its notes, with the Twilio token encrypted. Recordings stay in your Twilio account. It's personal information about other people, so keep the folder private and back it up.

## Making changes

```bash
npm test        # sessions, abandoned calls, calling hours, voicemail drop and the server
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Who gets dialed when is in [src/core.js](src/core.js).

## Want help?

Rapidfire is made by **Aman Dudeja**. If you'd like it set up for your sales team, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Rapidfire is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's company, people and calls are made up. Twilio is a trademark of its owner, and HubSpot, Salesforce, Pipedrive, Zapier and Make belong to theirs; Rapidfire isn't made by any of them or connected with them. The Rapidfire name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
