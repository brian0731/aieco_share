package aieco.light.mesh

import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.BitmapDrawable

internal class LaunchArtworkDrawable(resources: Resources, bitmap: Bitmap) :
    BitmapDrawable(resources, bitmap) {

    private val destination = RectF()

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        val scale = maxOf(
            bounds.width().toFloat() / bitmap.width,
            bounds.height().toFloat() / bitmap.height
        )
        val width = bitmap.width * scale
        val height = bitmap.height * scale
        val left = bounds.exactCenterX() - width / 2
        val top = bounds.exactCenterY() - height / 2
        destination.set(left, top, left + width, top + height)
    }

    override fun draw(canvas: Canvas) {
        val saved = canvas.save()
        canvas.clipRect(bounds)
        canvas.drawBitmap(bitmap, null, destination, paint)
        canvas.restoreToCount(saved)
    }
}
