export interface Product {
  id: string
  name: string
  description: string
  introduction: string
  price: number
  items: string[]
  listed: boolean
  photo?: string
  archived?: boolean
  stock: number | null
  netGrams?: number | null
  revision: number
}

// 货架、购物车、结算共享同一份服务器商品快照。
export const products: Product[] = []
