export default function AccessDenied() {
  return <main className="centered"><section className="notice">
    <span className="eyebrow">Access denied</span>
    <h1>Application registration required</h1>
    <p>Your FusionAuth account must be registered to the management application.</p>
    <form action="/auth/logout" method="post"><button type="submit">Sign out</button></form>
  </section></main>;
}
