"use client";

import { Component, type ReactNode } from "react";

export class GraphicsBoundary extends Component<{ children: ReactNode; onError: (message: string) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError("3D could not start on this device. The static preview and campaign planning remain available."); }
  render() { return this.state.failed ? null : this.props.children; }
}
