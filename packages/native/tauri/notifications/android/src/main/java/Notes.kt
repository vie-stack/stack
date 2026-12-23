package dev.viestack.plugins.notifications

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/** A notification: shown at once, or at `at` (ms since 1970). */
data class Note(val id: Int, val title: String, val body: String, val data: String?, val at: Long) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("title", title)
        .put("body", body)
        .put("data", data ?: JSONObject.NULL)
        .put("at", at)

    companion object {
        fun from(o: JSONObject) = Note(
            o.getInt("id"),
            o.getString("title"),
            o.optString("body", ""),
            if (o.isNull("data")) null else o.optString("data"),
            o.getLong("at"),
        )
    }
}

/** The scheduled notifications (kept in the plugin's store), the alarms that show them, and posting one. */
object Notes {
    const val EXTRA_ID = "dev.viestack.plugins.notifications.id"
    const val EXTRA_DATA = "dev.viestack.plugins.notifications.data"
    private const val STORE = "tvs-notifications"
    private const val KEY = "scheduled"
    private const val CHANNEL = "tvs-notifications"
    /** A notification missed while the phone was off still shows when it starts within this long. */
    private const val LATE = 24L * 60 * 60 * 1000
    /** Without the exact alarm permission, the system may show it this much later. */
    private const val WINDOW = 10L * 60 * 1000

    fun stored(context: Context): List<Note> {
        val raw = context.getSharedPreferences(STORE, Context.MODE_PRIVATE).getString(KEY, "[]") ?: "[]"
        return try {
            val list = JSONArray(raw)
            (0 until list.length()).map { Note.from(list.getJSONObject(it)) }
        } catch (e: Exception) {
            emptyList()
        }
    }

    private fun keep(context: Context, list: List<Note>) {
        val array = JSONArray()
        for (n in list) array.put(n.toJson())
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().putString(KEY, array.toString()).apply()
    }

    fun schedule(context: Context, note: Note) {
        keep(context, stored(context).filter { it.id != note.id } + note)
        alarm(context, note)
    }

    private fun alarmIntent(context: Context, id: Int): PendingIntent {
        val intent = Intent(context, AlarmReceiver::class.java).putExtra(EXTRA_ID, id)
        return PendingIntent.getBroadcast(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /** The alarm of `note`: exact when the app may set exact alarms, else within [WINDOW]; also in Doze. */
    private fun alarm(context: Context, note: Note) {
        val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = alarmIntent(context, note.id)
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
        when {
            exact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ->
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, note.at, pending)
            exact -> alarms.setExact(AlarmManager.RTC_WAKEUP, note.at, pending)
            else -> alarms.setWindow(AlarmManager.RTC_WAKEUP, note.at, WINDOW, pending)
        }
    }

    fun cancel(context: Context, id: Int) {
        keep(context, stored(context).filter { it.id != id })
        val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarms.cancel(alarmIntent(context, id))
        NotificationManagerCompat.from(context).cancel(id)
    }

    /** The alarm of `id` rang: shows it and forgets it. */
    fun ring(context: Context, id: Int) {
        val list = stored(context)
        val note = list.find { it.id == id } ?: return
        keep(context, list.filter { it.id != id })
        post(context, note)
    }

    /** After a restart or an update: the alarms again, and the ones missed meanwhile shown now. */
    fun restore(context: Context) {
        val now = System.currentTimeMillis()
        val list = stored(context)
        val later = list.filter { it.at > now }
        keep(context, later)
        for (n in list) if (n.at <= now && now - n.at < LATE) post(context, n)
        for (n in later) alarm(context, n)
    }

    private fun icon(context: Context): Int {
        val own = context.resources.getIdentifier("tvs_notification_icon", "drawable", context.packageName)
        return if (own != 0) own else context.applicationInfo.icon
    }

    fun post(context: Context, note: Note) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val label = context.applicationInfo.loadLabel(context.packageManager).toString()
            val channel = NotificationChannel(CHANNEL, label, NotificationManager.IMPORTANCE_DEFAULT)
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
        }
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra(EXTRA_ID, note.id)
            note.data?.let { putExtra(EXTRA_DATA, it) }
        }
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(icon(context))
            .setContentTitle(note.title)
            .setContentText(note.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(note.body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
        if (open != null) {
            builder.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    note.id,
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                ),
            )
        }
        try {
            manager.notify(note.id, builder.build())
        } catch (e: SecurityException) {
            // The permission was taken back since: nothing to show.
        }
    }
}

/** An alarm of [Notes]: shows its notification. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Notes.ring(context, intent.getIntExtra(Notes.EXTRA_ID, 0))
    }
}

/** The phone started again, or the app was updated: alarms are gone then, so they are set again. */
class Reschedule : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, "android.intent.action.QUICKBOOT_POWERON",
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> Notes.restore(context)
        }
    }
}
