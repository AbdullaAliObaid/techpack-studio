import { Component, type ReactNode } from 'react';

/**
 * Keeps one broken part of the editor (chart, 3D view, side panel) from blanking the rest. The design itself is not
 * touched: "Try again" draws the part again.
 */
export default class Boundary extends Component<{ label: string; children: ReactNode; className?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.warn(`${this.props.label} crashed`, error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className={`boundary ${this.props.className ?? ''}`} role="alert">
        <b>The {this.props.label} had a problem</b>
        <span>Your design is safe. Try again, and if it keeps happening, go Home and back in.</span>
        <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
