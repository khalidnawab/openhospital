# First-round rating

A page for rating pairs of model responses to clinical requests against a patient chart.
Raters sign in with Google, work through the cases one after another, and can stop and
pick up again later on any device.

Live page: https://khalidnawab.github.io/openhospital/

## What is in this repository

| File | What it is |
|---|---|
| `index.html` | The rating page. It holds no cases or responses. |
| `config.json` | The address of the Apps Script back end and the Google sign-in client ID. |
| `apps-script/Code.gs` | The back end. It runs as an Apps Script attached to the study's Google Sheet. |

The cases (charts, prompts and responses) are not in this repository. They live in a
private file in the study owner's Google Drive, and the back end hands them only to
signed-in raters whose email is on the Raters tab of the Sheet.

## How it works

1. The rater signs in with Google on the page.
2. The page sends the sign-in token to the back end, which checks it with Google and
   looks the email up on the Raters tab.
3. For a registered rater, the back end returns the cases plus that rater's saved
   drafts and submissions.
4. While the rater works, the page saves a draft every few seconds. On Submit, the
   answers go to the Submissions tab and the case is locked.

## The Google Sheet

| Tab | Holds |
|---|---|
| Raters | Email, name and notes for each registered rater |
| Submissions | One row per rater per case: the 7 ratings (1 = A much better ... 8 = B much better), comments on A and B, reasons, and the full record |
| Drafts | The latest unfinished work for each rater and case |
| Settings | `case_data_file_id` (the private case data file) and `google_client_id` |

## Setting up the back end

1. Create a blank Google Sheet. Open Extensions > Apps Script and paste in `apps-script/Code.gs`.
2. Run `setup` to create the four tabs, then put the case data file's Drive ID in Settings.
3. Run `authorize` and approve the permissions.
4. Deploy as a web app: Execute as Me, Who has access Anyone. Put the `/exec` address in `config.json`.
5. In Google Cloud Console, create an OAuth client ID of type Web application with
   `https://khalidnawab.github.io` as an authorized JavaScript origin. Put it in
   `config.json` and in Settings.

After changing `Code.gs`, use Deploy > Manage deployments > Edit > New version, so the
`/exec` address stays the same.

## Adding a rater

Add their email to the Raters tab. While the Google sign-in app is in Testing, also add
it under Audience > Test users in Google Cloud Console. The rater needs a Google Account
for that address.
