# Publishing Yoji on Google Play

Everything the project can provide is in this folder and in `docs/`. The rest happens in
Play Console (play.google.com/console).

## 1. Build the app bundle

Play takes an Android App Bundle (`.aab`), signed with your upload key.

1. Keep the upload key and its settings somewhere safe, outside the project, with a backup:
   `upload-key.jks` and `keystore.properties`. Neither may ever be committed (`.gitignore` covers them).
2. Put `keystore.properties` in the project folder. Its `storeFile=` line must point at where
   `upload-key.jks` actually is on your computer.
3. Build:

   ```bash
   ./gradlew bundleRelease
   ```

   The bundle is `app/build/outputs/bundle/release/app-release.aab`.

Without `keystore.properties`, release builds are signed with the debug key. Those install fine
on your own phone but Play rejects them.

For every later update, raise `versionCode` (and usually `versionName`) in `app/build.gradle.kts`.

Lost the upload key? Play App Signing holds the real app signing key, so Play Console's support
can reset the upload key. It takes a few days, so keep the backup.

## 2. Host the privacy policy

Play needs a public web page (not a PDF). `docs/privacy.html` is ready once you replace
`CONTACT_EMAIL` (two places) with the email address you want people to use.

Hosting options:
- **GitHub Pages:** free only for public repositories. Either make a small separate public repo
  that holds just `privacy.html`, or turn on Pages for this repo if your GitHub plan allows Pages
  on private repos (Settings → Pages → Deploy from branch → `main` / `docs`).
- **Google Sites** or any website you already have: paste the text in.

## 3. Create the app in Play Console

Create app → name "Yoji: Travel Visualizer", App, Free, and accept the declarations.

## 4. App content (Policy → App content)

| Form | Answer |
|---|---|
| Privacy policy | the URL from step 2 |
| Ads | No, the app has no ads |
| App access | All functionality is available without special access |
| Content rating | Questionnaire, category "All other app types". Answer No to violence, sexuality, language, controlled substances, gambling. No user-to-user interaction, no sharing of location with others, no digital purchases. This should come out as Everyone / PEGI 3. |
| Target audience | 13+ or 18+. Not designed for children (choosing under-13 brings the stricter Families rules) |
| News app | No |
| Data safety | Does the app collect or share user data? **No.** All the trip data stays on the device, and the app has no internet permission. |
| Government app | No |
| Financial features | None |
| Health | None |

## 5. Store listing

Copy the text from `listing.md` and upload the files from `graphics/`.

## 6. Closed test (required for new personal accounts)

1. Testing → Closed testing → create a track, upload `app-release.aab` and roll it out.
2. Add at least 12 testers by email (a Google Group or an email list works). Each one must
   accept the invite link from an Android phone and install the app.
3. Keep at least 12 testers opted in for 14 days in a row.
4. Then Dashboard → Apply for production. Google asks a few questions about the test and
   usually answers within about a week.

## 7. Production

Once approved: Production → Create new release → the same (or newer) bundle → Roll out.
The first review usually takes a few days.
