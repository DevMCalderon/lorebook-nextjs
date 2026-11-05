import { expect, test, type Page } from "@playwright/test";

// El indicador de desarrollo de Next.js se dibuja en la esquina inferior
// izquierda y tapa los botones flotantes del explorador.
async function hideNextDevTools(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
}

test("desktop shows the entry explorer open by default and can collapse it", async ({
  page,
}) => {
  await page.goto("/entries/new");
  await hideNextDevTools(page);

  const panel = page.getByRole("complementary", { name: "Entry explorer" });
  await expect(panel).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByRole("button", { name: "Open entry explorer" }),
  ).toBeHidden();

  await page
    .getByRole("button", { name: "Collapse entry explorer" })
    .click();

  await expect(panel).toBeHidden();

  const reopenButton = page.getByRole("button", {
    name: "Open entry explorer",
  });
  await expect(reopenButton).toBeVisible();

  await reopenButton.click();
  await expect(panel).toBeVisible();
});

test("mobile keeps the floating button and the entry explorer Sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/entries/new");
  await hideNextDevTools(page);

  await expect(
    page.getByRole("complementary", { name: "Entry explorer" }),
  ).toBeHidden();

  const openButton = page.getByRole("button", {
    name: "Open entry explorer",
  });
  await expect(openButton).toBeVisible({ timeout: 15000 });

  await openButton.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
