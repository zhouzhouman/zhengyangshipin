import { openProduct } from '../../utils/open-product'

Component({
  properties: { rows: Array, links: Boolean },
  data: { failedIds: {} as Record<string, boolean> },
  methods: {
    open(e: WechatMiniprogram.TouchEvent) {
      if (this.data.links) openProduct(e)
    },
    failed(e: WechatMiniprogram.CustomEvent) {
      const id = e.currentTarget.dataset.id
      this.setData({ failedIds: { ...this.data.failedIds, [id]: true } })
    }
  }
})
