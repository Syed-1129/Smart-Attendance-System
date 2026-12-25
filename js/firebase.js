// Firebase Web App configuration. These identifiers are public client config,
// not passwords. Protect data with Firestore Security Rules and restrict API keys
// to your website domains in Google Cloud when you deploy publicly.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "AIzaSyCxB836w8D9ZvkA9T2oqp4yV5BViR3OYP8",
  authDomain: "smart-attendance-6bcf4.firebaseapp.com",
  projectId: "smart-attendance-6bcf4",
  storageBucket: "smart-attendance-6bcf4.firebasestorage.app",
  messagingSenderId: "1064943597217",
  appId: "1:1064943597217:web:ec42c656ece0ef75eca2e0",
  measurementId: "G-J2CQV4TPJC"
};

export const firebaseConfigured = !Object.values(firebaseConfig).some(v => String(v).startsWith('YOUR_'));
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
