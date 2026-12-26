import { getBridge } from './bridge'

/** 项目内素材的 wb-media:// 地址（relativePath 如 assets/xxx.png、exports/xxx.gif）。 */
export function mediaUrl(projectId: string, relativePath: string): string {
  return getBridge().assets.getMediaUrl(projectId, relativePath)
}

/** 模板库条目的 wb-media:// 地址。 */
export function templateImageUrl(imageFile: string): string {
  return getBridge().templates.getImageUrl(imageFile)
}
