# FitTrack: how to put it online (step by step)

You'll use **GitHub Pages**. It's free, there's no monthly limit to worry about for an app this size, and you can do everything in your web browser. No command line needed. Plan on about 15 minutes the first time.

When you're done you'll have a link like `https://YOUR-NAME.github.io/fittrack/` that you can open on your phone and your son's phone.

---

## What's in the folder

| File / folder | What it does |
|---|---|
| `index.html` | The page itself |
| `app.js` | All the app logic (quick calorie/protein log, week totals, workouts, weight, water, backups, optional food search…) |
| `db.js` | Saves data on the phone (IndexedDB) |
| `styles.css` | The look |
| `sw.js` | Makes it open fast and work offline |
| `manifest.webmanifest` | Lets the phone install it like an app |
| `icons/` | App icons |
| `vendor/zxing.min.js` | Barcode reader for the optional food search (iPhones; Android uses the built-in one) |
| `DEPLOY.md` | This guide (optional to upload) |

Keep the folder structure exactly as it is: `icons` and `vendor` must stay as folders.

---

## Part 1: Make a free GitHub account (skip if you have one)

1. Go to **https://github.com/signup**.
2. Enter your email, a password and a username. Your username becomes part of your link, so pick something you like (for example `todfit`).
3. Verify your email when GitHub sends you the code.

## Part 2: Create a place for the app (a "repository")

1. Once signed in, click the **+** in the top-right corner, then **New repository**.
2. **Repository name:** `fittrack`
3. Choose **Public**. (Free GitHub Pages needs a public repository. Only the app's code is public. Your food logs, weights and photos never leave your phone.)
4. Leave everything else as it is and click **Create repository**.

## Part 3: Upload the files

1. Unzip `fittrack.zip` on your computer. You'll get a `fittrack` folder.
2. On the new repository page, click the link **uploading an existing file** (or **Add file → Upload files**).
3. Open the `fittrack` folder on your computer, select **everything inside it** (the files *and* the `icons` and `vendor` folders), and drag it all onto the GitHub page.
   - Use Chrome, Edge or Safari on a computer. Dragging folders works there.
   - Drag the *contents* of the folder, not the `fittrack` folder itself. `index.html` must end up at the top level.
4. Wait until every file shows in the list, then scroll down and click **Commit changes**.
5. Check: the repository's main page should list `index.html`, `app.js`, `icons`, `vendor`, and so on.

## Part 4: Turn on GitHub Pages

1. In the repository, click **Settings** (top menu, gear icon).
2. In the left sidebar, click **Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Under **Branch**, choose **main** and **/ (root)**, then click **Save**.
5. Wait 1–2 minutes and refresh the page. A box appears at the top: **"Your site is live at https://YOUR-NAME.github.io/fittrack/"**. That's your link.

## Part 5: Put it on your phones

**iPhone:**
1. Open the link in **Safari** (it must be Safari for this step).
2. Tap the **Share** button (square with an arrow).
3. Scroll down and tap **Add to Home Screen**, then **Add**.
4. Open FitTrack from the home screen icon from now on. Installing it also tells iOS to keep your data safe; Safari can clear data for sites you don't visit for a while, but not for installed apps.

**Android:**
1. Open the link in **Chrome**.
2. Tap **⋮** (top right), then **Install app** or **Add to Home screen**.


## Part 6 (optional): Food-search key

You can skip this. Everyday logging is just typing calories and protein on the Today screen. Food search and barcode scanning are an optional extra under **More → Food search**.

The search works right away with a shared demo key, but that only allows about 30 searches an hour. Your own key allows 1,000 an hour and is free.

1. Go to **https://fdc.nal.usda.gov/api-key-signup**.
2. Enter your name and email. The key arrives by email within a minute or two (a long string of letters and numbers).
3. In FitTrack, tap **More → Food search → Search key settings**, paste the key, and tap **Save key**.
4. Do the same on your son's phone (the key is saved per phone). You can both use the same key.

---

## Updating the app later (redeploying)

Whenever you get new versions of any files:

1. Go to your repository on GitHub (`https://github.com/YOUR-NAME/fittrack`).
2. Click **Add file → Upload files**.
3. Drag in **only the changed files** (or everything; uploading unchanged files is harmless). Files with the same name are replaced.
   - If a changed file lives inside a folder (like `icons/icon-192.png`), drag the whole folder so it lands in the right place.
4. Click **Commit changes**.
5. Wait 1–2 minutes. You can watch progress under the **Actions** tab (green check = live).
6. On each phone, close FitTrack completely and open it again. The app always checks for the newest version when you're online, so you'll see the update on the next open. If it still looks old, open it once more.

**If the update is a pull request** (Claude made the change on GitHub for you), there is nothing to upload:

1. Open the pull request link.
2. Scroll to the bottom and click **Merge pull request**, then **Confirm merge**.
3. Wait 1–2 minutes, then do step 6 above on each phone.

Updating never touches your data. Your logs live on the phone, not on GitHub.

---

## Backups (do this now and then)

**More → Backup & restore** has three buttons:

- **Download CSV (spreadsheet):** one file with every food, workout (one row per set), cardio, weight and water entry. It opens in Excel or Google Sheets, and it can also restore everything **except photos**.
- **Full backup incl. photos (.json):** everything including meal photos. Use this when you switch phones.
- **Restore from backup:** pick either file. Restoring adds to what's on the phone and doesn't delete anything, so restoring twice is safe.

Why two kinds? A CSV is plain text in rows and columns, so it can't hold pictures. The `.json` backup stores photos inside the file, so it's the one to use for a full move to a new phone.

On iPhone, the download opens the share sheet. Choose **Save to Files** (or AirDrop / email it to yourself).

**Switching phones:** on the old phone, tap Full backup and save it somewhere you can reach (Files / iCloud Drive / email). On the new phone, install FitTrack, tap More → Restore, and choose that file.

---

## Good to know

- **Each phone has its own data.** If you and your son each use your own phone, each phone keeps its own logs. The Family screen shows both people's streaks for whoever's data is on *that* phone. (Syncing between phones would need a server; that's a good "version 3" idea.)
- **Works offline** for logging food, workouts, weight and water. Only the optional food search and barcode lookup need internet.
- **Barcode lookups** use Open Food Facts, a free crowd-sourced database. If a product isn't found, tap **Create custom food**. The barcode is saved, so it scans instantly next time.

## If something goes wrong

| Problem | Fix |
|---|---|
| The link shows "404" | Wait 2 more minutes. Check that `index.html` is at the top level of the repository, not inside a `fittrack` folder. |
| App looks unstyled / broken | A file is missing or in the wrong folder. Compare the repository with the file table above. |
| Barcode camera doesn't open | Use the installed app or Safari/Chrome (not an in-app browser like Facebook's). Check camera permission in phone Settings. You can always type the number instead. |
| "Demo key hit its limit" | Add your own free key (Part 6). |
| Updates don't show | Close the app fully and reopen it, twice if needed. |
