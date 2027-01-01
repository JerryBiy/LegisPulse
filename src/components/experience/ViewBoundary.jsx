import { Component } from "react";

// Keep switching offices, navigating and signing out available during a module outage.
export class ViewBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="m-5 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-slate-800">
      <h2 className="mb-1 font-semibold">This view could not load.</h2>
      <p>Reload the page to get the latest version. You can also return to your bills.</p>
      <div className="mt-3 flex flex-wrap gap-4 font-medium text-teal-800 underline">
        <button type="button" onClick={() => window.location.reload()}>Reload page</button>
        <a href="/Dashboard">Open bills</a>
      </div>
    </div>;
  }
}
