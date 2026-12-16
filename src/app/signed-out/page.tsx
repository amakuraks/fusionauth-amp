import Link from "next/link";

export default function SignedOutPage() {
  return <main className="centered"><section className="notice">
    <span className="eyebrow">SIGNED OUT</span>
    <h1>You are signed out</h1>
    <p>Your management session has ended.</p>
    <Link className="primary-link" href="/auth/login">Sign in again</Link>
  </section></main>;
}
