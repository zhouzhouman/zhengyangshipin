import { isQuantity } from '../../services/purchase'

Component({
  properties: { value: { type: Number, value: 1 } },
  methods: {
    change(e: WechatMiniprogram.TouchEvent) {
      const delta = Number(e.currentTarget.dataset.delta)
      const next = this.data.value + delta
      if (Math.abs(delta) === 1 && isQuantity(next)) {
        this.triggerEvent('change', { value: next })
      }
    }
  }
})
