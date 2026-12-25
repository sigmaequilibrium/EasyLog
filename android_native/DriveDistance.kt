package com.easylog.app

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// Counts the kilometres of a drive from the positions that the phone reports, one after another. The web app counts by
// the same rule, and services/driveDistance.ts explains it. A change here belongs there too: tests/support/drives.txt
// holds drives that have to give the same distance everywhere.
//
// Nothing in this file needs Android, so that the tests can run it on any computer.

/** A position that the phone reported, or one where the car was. */
data class Fix(
    val latitude: Double,
    val longitude: Double,
    /** In metres */
    val accuracy: Double,
    /** In metres per second, or null when the phone does not say */
    val speed: Double?,
    /** When the phone was there, in milliseconds */
    val time: Long,
    /** How far the car had gone by then, in metres, as far as the speed tells it */
    val way: Double = 0.0
)

/** The place up to which a drive is counted, and the kilometres up to there. Counting goes on from it after a restart. */
data class CountedPlace(val latitude: Double, val longitude: Double, val accuracy: Double, val time: Long, val km: Double)

/** The way below 10 km/h that does not count yet */
data class SlowWay(
    /** Where it began */
    val from: Fix,
    /** In metres, as the speed tells it */
    val way: Double,
    /** How far from there the way is counted already, in metres */
    val far: Double = 0.0,
    /** How far the car has gone at speed since then, in metres */
    val run: Double = 0.0
)

/** Where the car stood before it went on slowly, as the places show it, and how far from there the way is counted */
data class Stand(val from: Fix, val far: Double = 0.0)

/** Where the places have checked the speed last, and how many positions came since */
data class SpeedCheck(val at: Fix, val fixes: Int = 0)

/** What a new position adds to the drive. */
private class Move(
    /** The way up to it and the slow way since then, as in Fix and DriveDistance */
    val way: Double,
    val slow: SlowWay?,
    /** Faster than a driver on foot */
    val isFast: Boolean,
    /** The phone said nothing on the way, so the straight line counts */
    val isLine: Boolean
)

/** A drive as far as it is counted. After a restart, `km` and `counted` are enough to go on with it. */
data class DriveDistance(
    /** Up to the newest position. It never falls. */
    val km: Double = 0.0,
    val counted: CountedPlace? = null,
    /** Where the car was in the last seconds, the newest position last */
    val trusted: List<Fix> = emptyList(),
    /** Positions where the car cannot be, unless the next ones agree with them */
    val doubtful: List<Fix> = emptyList(),
    /** Where the car was at speed since the counted place and the last check. This shows the bends of the road. */
    val road: List<Fix> = emptyList(),
    /** The way up to the counted place, in metres */
    val countedWay: Double = 0.0,
    /** How long the phone takes from one position to the next while the car moves, in seconds. 0 while that is unknown */
    val interval: Double = 0.0,
    /** How far the positions jump to and fro, in metres */
    val jitter: Double = 2.0,
    /** Where the phone began to say its speed at every position. Null when it always did */
    val toldFrom: Fix? = null,
    val slow: SlowWay? = null,
    val stand: Stand? = null,
    val checked: SpeedCheck? = null,
    /** Goes up with every check that finds the speed wrong, and down with every other one. The first check decides. */
    val doubt: Int = 2,
    /** How much farther than the places the speed has gone since the doubt began, in metres */
    val lead: Double = 0.0,
    /** How much farther than the speed the places have gone, in metres */
    val behind: Double = 0.0
) {
    private val countedFix: Fix get() = counted!!.let { Fix(it.latitude, it.longitude, it.accuracy, null, it.time, countedWay) }

    /** The last position of the car. After a restart, that is the counted place. */
    val last: Fix get() = trusted.lastOrNull() ?: countedFix

    /** The newest position that is at least three seconds older. A closer one says more about the noise than about the way. */
    private fun earlierThan(fix: Fix): Fix =
        (listOf(countedFix) + trusted).lastOrNull { secondsBetween(it, fix) >= 3 } ?: trusted.firstOrNull() ?: fix

    private fun isRecent(earlier: Fix, fix: Fix): Boolean = secondsBetween(earlier, fix) <= max(RECENT, 1.5 * interval)

    private val isRightSpeed: Boolean get() = doubt < WRONG

    /** True when the speed tells how far the car has gone since the counted place. */
    private val isBySpeed: Boolean get() = isRightSpeed && counted!!.time >= (toldFrom?.time ?: 0L)

    /** True when the car has finished a step a moment ago. Without a speed, only that shows that it drives. */
    private val isDriving: Boolean get() = counted!!.km > 0 && secondsBetween(countedFix, last) <= max(30.0, 3 * interval)

    /** True when the phone said nothing for a while between two of these positions, much longer than it usually does. */
    private fun isAfterSilence(fixes: List<Fix>): Boolean =
        fixes.zipWithNext(::secondsBetween).any { it > if (interval > 0) max(5.0, 1.5 * interval) else SILENCE }

    /** False for a position that jumps away. The car would have had to go faster or turn more sharply than it can. */
    private fun canBeAt(fix: Fix): Boolean {
        val last = last
        val far = metresBetween(last, fix)
        doubtful.lastOrNull()?.let { if (metresBetween(it, fix) < far) return false } // it speaks for the doubtful one
        if (isAfterSilence(listOf(last) + doubtful + fix)) return far < stepFor(last, fix, true) // the car can be anywhere

        val seconds = max(1.0, secondsBetween(last, fix))
        val isKnown = isTold(listOf(last, fix))
        val told = if (isRightSpeed) (listOf(last) + doubtful + fix).maxOf { it.speed ?: 0.0 } else 0.0
        val earlier = earlierThan(last)
        val before = max(3.0, secondsBetween(earlier, last))
        val speed = if (isKnown && doubt < WRONG - 1) told else max(told, metresBetween(earlier, last) / before)
        val faster = if (isKnown) min(3.0, 1.5 * seconds) else 1.5 * seconds
        val margin = maxOf(15.0, 5 * jitter, errorOf(last, fix))
        if (far > (min(FASTEST, speed) + faster) * seconds + margin) return false
        if (isKnown && isRightSpeed) return true

        // Where the car gets to when it goes on as before. With 3 m/s², it can be off by this much
        fun goOn(from: Double, to: Double) = to + (to - from) * seconds / before
        val ahead = last.copy(latitude = goOn(earlier.latitude, last.latitude), longitude = goOn(earlier.longitude, last.longitude))
        return metresBetween(ahead, fix) <= 1.5 * seconds * seconds + margin
    }

    /** The jitter with one more position. Noise goes to and fro, and a bend goes on to the same side. */
    private fun jitterWith(fix: Fix): Double {
        if (trusted.size < 3) return jitter
        val (first, second, third) = trusted.takeLast(3)
        if (secondsBetween(first, fix) > 18) return jitter // too far apart to tell noise from bends
        val (east, north) = offDrive(first, second, third)
        val (nextEast, nextNorth) = offDrive(second, third, fix)
        // A single jump is no jitter, so one position cannot raise it much
        val noise = min(-0.05 * (east * nextEast + north * nextNorth), max(4.0, jitter * jitter))
        return sqrt(max(0.0, 0.9 * jitter * jitter + noise))
    }

    /** The way from one position to another as the places show it, in metres. */
    private fun wayByPlaces(from: Fix, to: Fix): Double {
        val between = road.filter { it.time > from.time && it.time < to.time }
        return withoutNoise(wayWithBends(listOf(from) + between + to, errorOf(from, to), jitter), from, to)
    }

    /** The way through these positions as the speed tells it, in metres. */
    private fun wayBySpeed(fixes: List<Fix>): Double = fixes.zipWithNext().withIndex().sumOf { (i, pair) ->
        val (from, to) = pair
        val before = from.speed!!
        val now = to.speed!!
        val seconds = secondsBetween(from, to)
        val isRolling = i == 0 && (trusted.getOrNull(trusted.size - 2)?.speed ?: 0.0) >= STANDING // the last metre before a stop
        val told = (before + now) / 2 * seconds
        // When a position is late, the car can have stopped before it. Then it went only as far as it took to brake and to start again
        val stopping = (before * before + now * now) / 3
        val line = metresBetween(from, to)
        when {
            max(before, now) < STANDING && !isRolling -> 0.0
            seconds <= (if (interval > 0) 1.5 * interval else SILENCE) -> told
            fixes.size > 2 -> min(told, stopping)
            else -> min(told, max(0.8 * line, min(stopping, 1.5 * line + 2 * errorOf(from, to))))
        }
    }

    /** Moves the counted place on. */
    private fun countTo(to: Fix): DriveDistance {
        val way = if (isBySpeed) to.way - countedWay else wayByPlaces(countedFix, to)
        return copy(counted = placeOf(to, counted!!.km + kmOf(way)), countedWay = to.way)
    }

    /** Compares the speed with the places, every 90 metres or more. `isLine` means that no speed tells the last way. */
    private fun check(isLine: Boolean): DriveDistance {
        val at = last
        if (checked == null || isLine || checked.at.time < (toldFrom?.time ?: 0L)) return copy(checked = SpeedCheck(at))
        val from = checked.at
        val fixes = checked.fixes + 1
        val error = errorOf(from, at)
        val line = metresBetween(from, at)
        val told = at.way - from.way
        val slowWay = slow?.way ?: 0.0
        fun isFar(way: Double) = way >= max(90.0, 6 * error)
        val isStuck = isFar(line) && told + slowWay < 0.8 * line - 1.5 * error // such as a speed that is always 0
        if (fixes < 6 || !(isFar(told) || isStuck)) return copy(checked = SpeedCheck(from, fixes))

        // The car has gone at least the line from place to place. When two checks in a row find more than the speed told, that
        // counts too. Noise is no way, and a speed can come a second late
        val nowBehind = max(-30.0, behind + line - told - slowWay)
        val missed = if (isRightSpeed) max(0.0, min(behind, nowBehind) - 2 * error - (at.speed ?: 0.0)) else 0.0
        val now = at.copy(way = at.way + missed)
        val corrected = copy(trusted = trusted.dropLast(1) + now)

        // Places that are far apart cut the bends. On a winding road, they do not show whether the speed tells too much
        val seen = wayByPlaces(from, at)
        val isSparse = interval > 6
        val isRight = told >= (if (isSparse) 0.7 else 0.8) * seen && told <= (if (isSparse) 1.35 else 1.2) * seen
        val isOpen = isSparse && line < 0.7 * seen && told > seen && told < 2.5 * seen
        val nowDoubt = if (isRight) max(0, doubt - 1) else if (isOpen) doubt else min(WRONG + 2, doubt + 1)
        val nowLead = lead + told + missed - seen
        val next = corrected.copy(
            checked = SpeedCheck(now), doubt = nowDoubt, lead = if (nowDoubt > 0) nowLead else 0.0, behind = nowBehind - missed
        )
        if (isRightSpeed == next.isRightSpeed) return next

        // From here on the other one counts, and it counts for the way since the doubt began too
        val counting = corrected.countTo(now)
        val km = counting.counted!!.km + kmOf(if (next.isRightSpeed) nowLead else -nowLead)
        return next.copy(counted = counting.counted.copy(km = km), countedWay = counting.countedWay)
    }

    /** The way since the counted place, in metres. */
    private fun openWay(): Double {
        val from = countedFix
        val at = last
        if (!isBySpeed) return if (isDriving) withoutNoise(metresBetween(from, at), from, at) else 0.0
        if (slow == null) return at.way - from.way
        val slowLine = metresBetween(slow.from, at) - slow.far - 2 * errorOf(slow.from, at)
        return at.way - from.way + min(slow.way, max(SMALL, slowLine))
    }

    /** How the car came from the first of these positions to the last one. */
    private fun moveTo(fixes: List<Fix>): Move {
        val last = last
        val fix = fixes.last()
        val isFast = trusted.any { earlier ->
            val least = max(maxOf(10.0, 5 * jitter, 1.5 * errorOf(earlier, fix)), SLOW * secondsBetween(earlier, fix))
            isRecent(earlier, fix) && metresBetween(earlier, fix) >= least
        }
        if (!isTold(fixes)) return Move(last.way, null, isFast, isLine = false)

        val told = wayBySpeed(fixes)
        val line = metresBetween(last, fix)
        val isAtSpeed = fixes.zipWithNext { from, to -> (from.speed!! + to.speed!!) / 2 >= SLOW || max(from.speed, to.speed) >= 1.25 * SLOW }.any { it }
        val isLine = isAfterSilence(fixes) && line >= stepFor(last, fix, isAtSpeed)
        if (isAtSpeed || isLine) {
            val noise = if (isRough(last) || isRough(fix)) errorOf(last, fix) else 0.0
            val way = (if (isLine) max(told, line - noise) else told) + (slow?.let { confirmed(it, last) } ?: 0.0)
            val run = (slow?.run ?: 0.0) + way
            // A few quick metres are no drive yet. The driver on foot can have run
            val kept = slow?.takeIf { !isLine && run < 30 }?.let { SlowWay(it.from, 0.0, max(it.far, metresBetween(it.from, fix)), run) }
            return Move(last.way + way, kept, isFast || isRightSpeed, isLine)
        }

        // The slow way counts when the places have moved on by a long step
        val (from, way, far) = slow ?: SlowWay(last, 0.0)
        val slowWay = way + told
        val step = metresBetween(from, fix) - far
        // A speed of 0 can be wrong, so there the places say whether the car is fast
        val isReallyFast = isFast && !(isRightSpeed && isMoving(fixes))
        if (step < stepFor(from, fix, false)) return Move(last.way, SlowWay(from, slowWay, far), isReallyFast, isLine)
        val nowWay = last.way + if (slowWay <= 1.25 * step + 2 * errorOf(from, fix)) slowWay else step
        // A driver who walks around the car comes back, and a car goes on
        val isNear = far + step < NEARBY
        return Move(nowWay, if (isNear) SlowWay(from, 0.0, far + step) else SlowWay(fix.copy(way = nowWay), 0.0), isReallyFast, isLine)
    }

    /** True when the speed has told no way since the last check. It may be one that is always 0. */
    private fun isMute(way: Double, slow: SlowWay?): Boolean = checked != null && way + (slow?.way ?: 0.0) == checked.at.way

    /** Takes the last of these positions into the memory. */
    private fun remember(fixes: List<Fix>, move: Move): DriveDistance {
        val last = last
        val at = fixes.last().copy(way = move.way)
        val isKnown = isTold(fixes) && isRightSpeed
        val wasMute = isKnown && isMute(last.way, slow)
        val staysMute = wasMute && isMute(move.way, move.slow)
        // Without a right speed, a place can only be a bend when the car has really moved in the last seconds
        val earlier = earlierThan(at)
        val hasMoved = metresBetween(earlier, at) >= maxOf(5 * jitter, 0.6 * errorOf(earlier, at), SLOW * secondsBetween(earlier, at))
        val isRoad = move.isFast && ((isKnown && isMoving(fixes)) || ((staysMute || !isKnown) && hasMoved))
        val since = min(counted!!.time, checked?.at?.time ?: Long.MAX_VALUE)
        val road = if (wasMute && !staysMute) emptyList() else road.filter { it.time > since }
        // Right after a restart, the counted place is the only one that shows how the car moves. The places since then are road too
        val isRestart = !isKnown && trusted.isNotEmpty() && earlier.time < trusted.first().time
        val before = if (isRestart) trusted.filter { it.time > (road.lastOrNull()?.time ?: 0L) } else emptyList()
        return copy(
            trusted = trusted.filterIndexed { i, old -> isRecent(old, at) || i >= trusted.size - 2 } + at,
            doubtful = emptyList(),
            road = if (isRoad) road + before + at else road,
            interval = if (isMoving(fixes)) secondsBetween(fixes[fixes.size - 2], at) else interval,
            jitter = if (isRough(at) != isRough(last)) firstJitter(at) else if (fixes.size == 2) jitterWith(at) else jitter,
            toldFrom = if (isTold(fixes)) toldFrom else at,
            slow = move.slow
        )
    }

    /** Moves the counted place on when the way since then is long enough. `skipped` are places where the car was not. */
    private fun countStep(skipped: List<Fix>, isFast: Boolean): DriveDistance {
        val at = last
        val start = countedFix
        var next = this
        val bend = road.lastOrNull()
        if (bend != null && !isFast && !isBySpeed && !isRecent(bend, at) && metresBetween(start, at) < stepFor(start, at, true)) {
            // The car is still here after a while, so the bends since the counted place were noise
            next = next.copy(road = next.road.filter { it.time <= start.time })
        }
        if (counted!!.km == 0.0 && at.accuracy < start.accuracy / 2 && metresBetween(start, at) <= start.accuracy) {
            // Nothing is counted yet, and this position tells better where the way begins
            next = next.copy(counted = placeOf(at, 0.0), checked = SpeedCheck(at))
        }
        // When the phone tells its speed again and the car moves, the places count up to where that began
        if (next.isRightSpeed && !next.isBySpeed && at.way > next.toldFrom!!.way) next = next.countTo(next.toldFrom!!)
        val from = next.countedFix
        if (next.isBySpeed) return if (at.way - from.way >= stepFor(from, at, true)) next.countTo(at) else next

        // One position is no proof that the car has moved on. Three in a row are, and so is a car that stops after it drove
        val row = (next.trusted.dropLast(1) + skipped + at).filter { it.time > from.time }.takeLast(3)
        val isQuick = isFast && next.wayByPlaces(from, at) >= SLOW * secondsBetween(from, at)
        val stand = next.stand?.takeIf { !isQuick } ?: Stand(from)
        val hasMovedOn = row.size == 3 && row.all { metresBetween(stand.from, it) - stand.far >= stepFor(stand.from, it, isQuick) }
        val isClear = metresBetween(start, at) >= 3 * errorOf(start, at) && next.road.count { it.time > start.time } >= 3
        val hasJustDriven = bend != null && bend !== at && bend.time == trusted.getOrNull(trusted.size - 2)?.time
        val isStop = hasJustDriven && (!isFast || isClear) && skipped.isEmpty() && next.isDriving
        if (!hasMovedOn && !isStop) return next
        val to = if (isStop) at else row.first { place -> skipped.none { it === place } }
        val far = metresBetween(stand.from, to)
        // A driver who walks around the car comes back, and a car goes on
        next = next.countTo(to).copy(stand = if (!isQuick && !isStop && far < NEARBY) Stand(stand.from, far) else null)
        if (!next.isRightSpeed || next.toldFrom === at) return next
        // The way since then stays open. What the speed has told of it before is counted
        return next.copy(slow = SlowWay(to, metresBetween(to, at)), checked = SpeedCheck(at))
    }

    /** The car is at this position. It was not at the skipped ones, but the phone was awake there and may have told its speed. */
    private fun driveTo(fix: Fix, skipped: List<Fix>): DriveDistance {
        val fixes = listOf(last) + skipped + fix
        val move = moveTo(fixes)
        val next = remember(fixes, move).countStep(skipped, move.isFast).check(move.isLine)
        return next.copy(km = max(next.km, next.counted!!.km + kmOf(next.openWay())))
    }

    /** How far a position is off the way that the car took before and after it, in degrees. Null when a car can have come there. */
    private fun leapTo(fix: Fix, after: Fix): Pair<Double, Double>? {
        val last = last
        val noise = maxOf(20.0, 8 * jitter, (if (isRough(last) || isRough(fix)) 2.5 else 1.0) * errorOf(last, fix))
        if (trusted.any { metresBetween(it, fix) <= noise }) return null // it was near that place a moment ago
        val seconds = secondsBetween(last, fix)
        val (eastBefore, northBefore) = speedBetween(earlierThan(last), last, 3.0)
        val (eastAfter, northAfter) = speedBetween(fix, after, 1.0)
        val (lineEast, lineNorth) = eastAndNorth(last, fix)
        val east = lineEast - seconds * (eastBefore + eastAfter) / 2
        val north = lineNorth - seconds * (northBefore + northAfter) / 2
        // The car can have changed its speed at any moment in between
        val change = seconds * hypot(eastBefore - eastAfter, northBefore - northAfter) / 2 + 0.75 * seconds * seconds
        if (hypot(east, north) <= change + noise) return null
        return north / PER_DEGREE to east / (PER_DEGREE * cos(Math.toRadians(last.latitude)))
    }

    /** The drive with all its places moved by this many degrees. Nobody drove that way. */
    private fun movedBy(latitude: Double, longitude: Double): DriveDistance {
        fun move(fix: Fix) = fix.copy(latitude = fix.latitude + latitude, longitude = fix.longitude + longitude)
        return copy(
            counted = counted!!.copy(latitude = counted.latitude + latitude, longitude = counted.longitude + longitude),
            trusted = trusted.map(::move),
            road = road.map(::move),
            toldFrom = toldFrom?.let(::move),
            slow = slow?.copy(from = move(slow.from)),
            stand = stand?.copy(from = move(stand.from)),
            checked = checked?.copy(at = move(checked.at))
        )
    }

    /** Takes in a position where the car cannot be, as far as the last ones show. */
    private fun takeDoubtful(fix: Fix): DriveDistance {
        val last = last
        val doubtful = doubtful.takeLast(9) + fix
        val row = doubtful.takeLast(3)
        val gaps = row.zipWithNext(::secondsBetween)
        val isRow = row.size == 3 && gaps.max() <= max(SILENCE, 3 * gaps.min())
        if (!isRow || !isPossible(row[0], row[1]) || !isPossible(row[1], fix)) return copy(doubtful = doubtful)

        // Three in a row agree, so the car is there
        var from = this
        if (!isAfterSilence(listOf(last) + doubtful)) {
            leapTo(row[0], fix)?.let { (latitude, longitude) -> from = movedBy(latitude, longitude) }
        } else if (!isPossible(last, fix)) {
            from = movedBy(row[0].latitude - last.latitude, row[0].longitude - last.longitude)
        } else if (row.drop(1).fold(startAt(row[0], 0.0), DriveDistance::countFix).last.time < fix.time) {
            return driveTo(fix, doubtful.dropLast(1)) // they do not show how it went on
        }
        return row.drop(1).fold(from.copy(doubtful = emptyList()).driveTo(row[0], doubtful.dropLast(3)), DriveDistance::countFix)
    }

    /** Takes in the next position. Returns the same drive when the position says nothing about the distance. */
    fun countFix(reported: Fix): DriveDistance {
        if (!(reported.accuracy > 0 && reported.accuracy <= MAX_PLACE_ACCURACY)) return this
        val fix = reported.copy(speed = reported.speed?.takeIf { it >= 0 })
        if (counted == null) return startAt(fix, km)
        val last = last
        if (fix.time < last.time - 10_000) {
            // The clock was set back. The counting goes on as after a restart
            return DriveDistance(km, counted.copy(time = fix.time)).countFix(fix)
        }
        if (fix.time < last.time) return this // it came late
        if (isSamePlace(last, fix)) return if (doubtful.isEmpty()) this else copy(doubtful = emptyList())
        val before = doubtful.lastOrNull()
        if (before != null && isSamePlace(before, fix) && secondsBetween(before, fix) < 1) return this // it came twice

        // A position that says less than the last one waits for a better one. With both faults, it comes from the network and waits longer
        val isWorse = isRough(fix) && !isRough(last)
        val saysLess = fix.speed == null && last.speed != null
        val patience = if (isWorse && fix.speed == null) 30 else if (isWorse || saysLess) 10 else 0
        if (patience > 0 && secondsBetween(last, fix) <= patience) return this
        return if (canBeAt(fix)) driveTo(fix, doubtful) else takeDoubtful(fix)
    }

    /** The drive when it is over. After a silence, a place far away counts now, although no other one has confirmed it. */
    fun atEnd(): DriveDistance {
        val end = doubtful.lastOrNull()
        if (end == null || counted == null) return this
        val last = last
        if (!isAfterSilence(listOf(last) + doubtful) || !isPossible(last, end)) return this
        return startAt(end, max(km, counted.km + kmOf(openWay() + metresBetween(last, end))))
    }

    companion object {
        /** In metres. A rougher position says nothing about the place. */
        const val MAX_PLACE_ACCURACY = 100.0

        /** In metres. Rougher positions come from reflections between houses or from the network. */
        const val EXACT = 18.0

        private const val SLOW = 10 / 3.6 // metres per second, faster than a driver on foot
        private const val STANDING = 0.9 // metres per second. Below that, the speed of a phone that lies still is noise
        private const val FASTEST = 160 / 3.6 // metres per second
        private const val SILENCE = 12.0 // seconds
        private const val RECENT = 12.0 // seconds
        private const val NEARBY = 100.0 // metres. A driver who walks around the car stays closer
        private const val WRONG = 3 // from this doubt on, the places count
        private const val SMALL = 3.0 // metres. The way around a stop is not longer, and it always counts
        private const val COMPENSATION = 0.985 // the logbook may be a little short, but never too long
        private const val PER_DEGREE = 6_371_000 * PI / 180 // metres

        private fun startAt(fix: Fix, km: Double): DriveDistance {
            val at = fix.copy(way = 0.0)
            return DriveDistance(km, placeOf(at, km), trusted = listOf(at), checked = SpeedCheck(at))
        }

        fun metresBetween(from: Fix, to: Fix): Double {
            if (isSamePlace(from, to)) return 0.0
            val north = sin(Math.toRadians(to.latitude - from.latitude) / 2)
            val east = sin(Math.toRadians(to.longitude - from.longitude) / 2)
            val a = north * north + cos(Math.toRadians(from.latitude)) * cos(Math.toRadians(to.latitude)) * east * east
            return 6_371_000 * 2 * atan2(sqrt(a), sqrt(1 - a))
        }

        private fun isSamePlace(one: Fix, other: Fix): Boolean = one.latitude == other.latitude && one.longitude == other.longitude

        private fun secondsBetween(from: Fix, to: Fix): Double = max(0L, to.time - from.time) / 1000.0

        private fun kmOf(metres: Double): Double = metres / 1000 * COMPENSATION

        private fun errorOf(from: Fix, to: Fix): Double = max(from.accuracy, to.accuracy)

        private fun isRough(fix: Fix): Boolean = fix.accuracy > EXACT

        /** The shortest way that counts, in metres. Noise cannot fake it. It has more time to try while the car is slow. */
        private fun stepFor(from: Fix, to: Fix, isFast: Boolean): Double =
            if (isFast) max(30.0, 2.5 * errorOf(from, to)) else max(50.0, 4 * errorOf(from, to))

        private fun placeOf(fix: Fix, km: Double) = CountedPlace(fix.latitude, fix.longitude, fix.accuracy, fix.time, km)

        /** True when the phone told its speed at each of these positions. */
        private fun isTold(fixes: List<Fix>): Boolean = fixes.all { it.speed != null }

        private fun isMoving(fixes: List<Fix>): Boolean = fixes.all { it.speed == null || it.speed >= STANDING }

        /** False when even the fastest car takes longer. Phones claim to be more exact than they are. */
        private fun isPossible(from: Fix, to: Fix): Boolean =
            metresBetween(from, to) <= FASTEST * max(1.0, secondsBetween(from, to)) + max(15.0, 3 * errorOf(from, to))

        /** The way from one place to another in metres, to the east and to the north. */
        private fun eastAndNorth(from: Fix, to: Fix): Pair<Double, Double> =
            (to.longitude - from.longitude) * PER_DEGREE * cos(Math.toRadians(from.latitude)) to (to.latitude - from.latitude) * PER_DEGREE

        /** Metres per second to the east and to the north. In less than `least` seconds, noise would look like speed. */
        private fun speedBetween(from: Fix, to: Fix, least: Double): Pair<Double, Double> {
            val (east, north) = eastAndNorth(from, to)
            val seconds = max(least, secondsBetween(from, to))
            return east / seconds to north / seconds
        }

        /** How far a place is off the line between two others, in metres. */
        private fun offLine(place: Fix, from: Fix, to: Fix): Double {
            val (east, north) = eastAndNorth(from, place)
            val (toEast, toNorth) = eastAndNorth(from, to)
            val square = toEast * toEast + toNorth * toNorth
            val along = if (square > 0) ((east * toEast + north * toNorth) / square).coerceIn(0.0, 1.0) else 0.0
            return hypot(east - along * toEast, north - along * toNorth)
        }

        /** How far a position is off an even drive from the one before to the one after it, in metres to the east and to the north. */
        private fun offDrive(before: Fix, fix: Fix, after: Fix): Pair<Double, Double> {
            val share = secondsBetween(before, fix) / max(1.0, secondsBetween(before, after))
            val (east, north) = eastAndNorth(before, fix)
            val (toEast, toNorth) = eastAndNorth(before, after)
            return east - share * toEast to north - share * toNorth
        }

        /** The jitter to expect when the positions begin to come from the network, or from GPS again. */
        private fun firstJitter(fix: Fix): Double = max(2.0, fix.accuracy / 3)

        /** The way through these places in metres. A place is a bend when it is farther off the line than noise explains. */
        private fun wayWithBends(places: List<Fix>, error: Double, jitter: Double): Double {
            val from = places.first()
            val to = places.last()
            var farthest = 0.0
            var bend = 0
            for (i in 1 until places.size - 1) {
                val off = offLine(places[i], from, to)
                if (off > max(maxOf(farthest, 5.0, 3.8 * jitter), 0.75 * max(error, places[i].accuracy))) {
                    farthest = off
                    bend = i
                }
            }
            if (bend == 0) return metresBetween(from, to)
            return wayWithBends(places.subList(0, bend + 1), error, jitter) + wayWithBends(places.subList(bend, places.size), error, jitter)
        }

        /** A way without what noise adds to it, in metres. Positions of the same moment are off by the same, later ones are not. */
        private fun withoutNoise(way: Double, from: Fix, to: Fix): Double {
            val error = errorOf(from, to)
            return sqrt(max(0.0, way * way - error * error * min(1.0, secondsBetween(from, to) / 40)))
        }

        /** The slow way as far as the places confirm it, in metres. A driver who loads the car walks a lot and gets nowhere. */
        private fun confirmed(slow: SlowWay, to: Fix): Double {
            val line = max(0.0, metresBetween(slow.from, to) - slow.far)
            return if (slow.way <= 1.25 * line + SMALL) slow.way else max(0.0, line - 2 * errorOf(slow.from, to))
        }
    }
}
