# ClassPulse — Smart Classroom Attendance

ClassPulse is a static HTML/CSS/JavaScript application using Firebase Authentication and Cloud Firestore. The website can be deployed to Vercel; Firebase continues to provide the backend.

## Project structure

```text
ClassPulse/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── app.js
│   └── firebase.js
├── firestore.rules
└── README.md
```

Keep these filenames and folders unchanged because `index.html` loads `css/style.css` and `js/app.js`, and `app.js` imports `./firebase.js`.

## Firebase setup

1. In Firebase Console, open Authentication → Settings → Authorized domains.
2. Keep `localhost` for local testing. After deploying, add the exact Vercel domain (for example, `classpulse-yourname.vercel.app`).
3. Confirm Email/Password is enabled under Authentication → Sign-in method.
4. Confirm the Firestore database is the same project referenced in `js/firebase.js`.
5. Publish the contents of `firestore.rules` under Firestore Database → Rules. The updated rules restrict attendance writes to the signed-in student, their assigned course, and a currently active/unexpired session.
6. The `users` profile documents must be provisioned by an admin. Do not let public visitors create or edit profiles.
7. Keep each user's Firestore profile at `users/{exact Firebase Auth UID}`. The role must be `admin`, `teacher`, or `student`; `courseIds` must be an array. Student profiles also need `studentCode`.

The Firebase web configuration in `js/firebase.js` is client-side configuration, not a password. Firestore Security Rules are what protect the data. Restrict the Firebase API key to the required website domains in Google Cloud after deployment.

## Deploy to Vercel

1. Put this project folder in a GitHub repository. Make sure `index.html`, `css/`, `js/`, and `firestore.rules` are at the repository root as shown above.
2. Sign in to Vercel using GitHub and choose **Add New → Project**.
3. Import the ClassPulse repository.
4. For this plain HTML/CSS/JavaScript project, choose **Other** as the framework preset. Leave Build Command and Output Directory empty (or use `.` as the output directory if Vercel asks for one).
5. Click **Deploy**.
6. Open the generated HTTPS URL on the laptop and phone.
7. Add that exact Vercel hostname to Firebase Authentication → Settings → Authorized domains, then reload and test sign-in.

No ngrok or local server is needed after deployment. Vercel hosts the frontend; Firebase remains the database and authentication service.

## Test checklist

- Sign in separately as admin, teacher and student.
- Confirm teachers can create and close sessions for assigned courses.
- Confirm students can scan the current QR from a phone over HTTPS.
- Confirm the student sees a success or already-recorded message after scanning.
- Confirm the teacher's live attendance list and reports show the record.
- Confirm a student cannot check into a course they are not enrolled in.
- Confirm expired or closed QR sessions are rejected.

## Notes

- The QR scanner library is loaded from the `html5-qrcode` CDN, so phones need an internet connection when opening the scanner page.
- The rotating QR code reduces reuse of old screenshots but cannot prevent someone from sharing a currently valid QR code.
- The attendance percentage is only meaningful when the total number of held classes is maintained correctly.
- Never publish Firestore rules that allow unrestricted reads or writes.

## Important implementation notes

- Teachers and students now load only their assigned course documents. An unfiltered `courses` collection query is not permitted by the supplied Firestore rules.
- The app is a static site: no Vercel build command is required. Keep `index.html` at the repository root.
- Camera scanning requires HTTPS on phones. Vercel provides HTTPS automatically; add the deployed hostname to Firebase Authentication's Authorized domains.
- Test the published Firestore rules with separate admin, teacher and student accounts before using real attendance data.
