package com.nadanaloga.nadanaloga_mobile

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Android tells the app when it has just been replaced by a newer version —
 * including when Google Play auto-updated it overnight. This posts
 * "Nadanaloga was updated" with what is new, so families know without having
 * to open the app. The list is the same assets/whats_new.txt the app shows.
 */
class AppUpdatedReceiver : BroadcastReceiver() {
    @SuppressLint("MissingPermission")
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try {
            val manager = NotificationManagerCompat.from(context)
            if (!manager.areNotificationsEnabled()) return

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT
                )
                channel.description = "Tells you when the app has been updated and what is new."
                context.getSystemService(NotificationManager::class.java)
                    ?.createNotificationChannel(channel)
            }

            val version = context.packageManager
                .getPackageInfo(context.packageName, 0).versionName ?: ""
            val points = try {
                context.assets.open("flutter_assets/assets/whats_new.txt").bufferedReader().use { r ->
                    r.readLines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }
                }
            } catch (e: Exception) {
                emptyList()
            }

            val summary = if (version.isEmpty()) "Tap to see what's new."
            else "You are now on version $version. Tap to see what's new."
            val detail = if (points.isEmpty()) summary
            else "What's new in $version:\n" + points.joinToString("\n") { "• $it" }

            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
            val tap = if (open == null) null else PendingIntent.getActivity(
                context, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val notification = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_app_updated)
                .setContentTitle("Nadanaloga was updated")
                .setContentText(summary)
                .setStyle(NotificationCompat.BigTextStyle().bigText(detail))
                .setAutoCancel(true)
                .setContentIntent(tap)
                .build()
            manager.notify(NOTIFICATION_ID, notification)
        } catch (e: Exception) {
            // A missing notification must never break an update.
        }
    }

    companion object {
        private const val CHANNEL = "app_updates"
        private const val NOTIFICATION_ID = 2301
    }
}
