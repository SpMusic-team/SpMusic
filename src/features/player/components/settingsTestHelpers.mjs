export async function openSettingsPage(page,...labels) {
  await page.locator('.window-settings-trigger').click()
  const pane = page.locator('.player-settings .settings-pane[data-active=true]')
  for (const label of labels) await pane.getByText(label,{exact:true}).click()
  return pane
}

export async function closeSettingsPage(page) {
  await page.locator('.window-settings-trigger').click()
  await page.locator('.player-settings').waitFor({state:'detached'})
}

export async function setRatingMode(page,label) {
  const pane = await openSettingsPage(page,'外观','播放器界面')
  await pane.getByRole('button',{name:label==='五星评分'?'5 星级总分评价':'顶/踩',exact:true}).click()
  await closeSettingsPage(page)
}
