export const avatars = [
  { id: 'fortune', mark: '福', label: '绛红福印' },
  { id: 'spring', mark: '春', label: '青玉春印' },
  { id: 'joy', mark: '喜', label: '朱砂喜印' },
  { id: 'gift', mark: '礼', label: '墨金礼印' }
] as const

export type AvatarId = typeof avatars[number]['id']
export interface UserInfo {
  nickname: string
  avatarId: AvatarId
  avatarData?: string
  profileRevision?: number
  needsProfile?: boolean
}

export const nicknameLimit = 64
export const defaultUser: UserInfo = { nickname: '新春礼客', avatarId: 'fortune' }

export const avatarPrefix='data:image/jpeg;base64,'
export function avatarImage(data?: string) {
  return data ? avatarPrefix + data : ''
}

export function avatarFor(id: string) {
  return avatars.find(avatar => avatar.id === id) || avatars[0]
}
