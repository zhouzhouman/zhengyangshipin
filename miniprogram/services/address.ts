export interface AddressForm {
  name: string
  phone: string
  region: string[]
  detail: string
  isDefault: boolean
}

export interface Address extends AddressForm {
  id: string
}
