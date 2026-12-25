package com.easylog.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos

private const val METRES_PER_DEGREE = PI * 6_371_000 / 180

/** Counts the drives of tests/support/drives.txt, which explains itself. The web app has to get the same distances. */
class DriveDistanceTest {
    private val lines = File("../support/drives.txt").readLines().filterNot { it.isEmpty() || it.startsWith("#") }
    private val names = lines.filter { it.startsWith("drive ") }

    /** The positions and restarts of one drive. */
    private fun reportsOf(drive: String) = lines.drop(lines.indexOf(drive) + 1).takeWhile { !it.startsWith("drive ") }

    private fun fixFrom(report: String): Fix {
        val (second, east, north, accuracy, speed) = report.split(" ")
        val latitude = -33.8
        return Fix(
            latitude = latitude + north.toDouble() / METRES_PER_DEGREE,
            longitude = 151 + east.toDouble() / (METRES_PER_DEGREE * cos(latitude * PI / 180)),
            accuracy = accuracy.toDouble(),
            speed = speed.toDoubleOrNull(),
            time = 1_782_259_200_000 + (second.toDouble() * 1000).toLong()
        )
    }

    private fun count(drive: String): DriveDistance = reportsOf(drive).fold(DriveDistance()) { before, report ->
        val after = if (report == "restart") DriveDistance(before.km, before.counted) else before.countFix(fixFrom(report))
        assertTrue("$drive: ${after.km} after ${before.km}", after.km >= before.km)
        after
    }

    @Test
    fun `every drive is as long as in the web app`() {
        assertTrue("${names.size} drives", names.size > 20)
        val different = names.mapNotNull { drive ->
            val metres = count(drive).atEnd().km * 1000 / 0.985
            "$drive, and $metres here".takeIf { abs(metres - drive.substringAfterLast(" ").toDouble()) > 0.06 }
        }
        assertEquals(emptyList<String>(), different)
    }

    @Test
    fun `a position without an accuracy or with a very rough one changes nothing`() {
        val drive = count(names.first())
        for (accuracy in listOf(0.0, -1.0, Double.NaN, 100.1, 2500.0)) {
            assertEquals(drive, drive.countFix(drive.last.copy(latitude = -33.7, accuracy = accuracy)))
        }
    }
}
