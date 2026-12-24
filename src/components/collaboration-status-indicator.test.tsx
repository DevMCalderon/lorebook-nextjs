// Comprueba que el indicador no afirme persistencia local al perder la conexión.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CollaborationStatusIndicator } from "./collaboration-status-indicator";

afterEach(cleanup);

describe("CollaborationStatusIndicator", () => {
  it("shows pending changes instead of local persistence when offline with edits", () => {
    render(
      <CollaborationStatusIndicator
        status="offline"
        error={null}
        onRetry={() => {}}
        hasPendingChanges
      />,
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Offline — changes pending");
    expect(status.textContent).not.toContain("saved locally");
  });

  it("shows a neutral offline label when there are no pending changes", () => {
    render(
      <CollaborationStatusIndicator
        status="offline"
        error={null}
        onRetry={() => {}}
        hasPendingChanges={false}
      />,
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Offline");
    expect(status.textContent).not.toContain("changes pending");
    expect(status.textContent).not.toContain("saved locally");
  });

  it("keeps the synced label unchanged", () => {
    render(
      <CollaborationStatusIndicator
        status="synced"
        error={null}
        onRetry={() => {}}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Synced");
  });
});
