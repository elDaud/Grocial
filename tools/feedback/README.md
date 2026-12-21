# Feedback script (Google Apps Script)

The app's feedback form sends notes and screenshots to `Code.gs`, which runs in your own Google account and saves them
in a private Drive folder called **Grocial feedback**: a spreadsheet with one row per note, and a **Screenshots** folder.
People sending feedback don't sign in.

## One-time setup (about 10 minutes, on a computer)

1. Signed in to a personal Gmail (a university or work account may block public access), open
   [script.google.com](https://script.google.com) and press **New project**. Name it `Grocial feedback`.
2. Delete what's in the editor, paste all of `Code.gs`, and press **Save**.
3. Press **Deploy → New deployment**. Next to **Select type**, press the gear and pick **Web app**. Set:
   - **Execute as:** Me
   - **Who has access:** Anyone
4. Press **Deploy**, then **Authorize access**, and pick your account. Google warns that it hasn't verified the app,
   because it's your own script: press **Advanced → Go to Grocial feedback**, then **Allow**.
5. Copy the **Web app URL** (it ends in `/exec`) and set it as `FEEDBACK_URL` in `js/app.js`. The link at the bottom of
   every tab appears once it's set. Opening the URL in a browser should say "Grocial feedback is running."

The folder and spreadsheet appear in your Drive when the first note arrives.

**Changing the script later:** paste the new code, then **Deploy → Manage deployments → edit (pencil) → Version: New
version → Deploy**. This keeps the same URL.

## Limits and privacy

- The URL is in the app's public code, so anyone could send to it. The script takes at most 100 notes and 60 images a
  day, 3 images of 1.5 MB per note, and only JPEG images. Change the numbers at the top of `Code.gs`.
- The app turns each image into a smaller JPEG before sending, which also drops hidden details such as location.
- Google's permission screen asks for all of your Drive, because Apps Script has no narrower choice for creating
  folders. The script only creates and opens its own folder, spreadsheet and images.
- To stop all feedback: **Deploy → Manage deployments → Archive**, and set `FEEDBACK_URL` to `""`.
