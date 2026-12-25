// Runs the Kotlin files of android_native/ on this computer. Robolectric brings the code of Android itself, so the tests
// need no phone and no Android SDK.
import java.util.zip.ZipFile

plugins {
    kotlin("jvm") version "2.0.21"
}

repositories {
    // Without Gradle's own metadata, which refuses these libraries in a project that is not an Android app
    google { metadataSources { mavenPom(); artifact(); ignoreGradleMetadataRedirection() } }
    mavenCentral()
}

/** Takes the classes out of a library for Android. */
abstract class ClassesOfAar : TransformAction<TransformParameters.None> {
    @get:InputArtifact
    abstract val aar: Provider<FileSystemLocation>

    override fun transform(outputs: TransformOutputs) {
        val file = aar.get().asFile
        ZipFile(file).use { zip ->
            val classes = zip.getEntry("classes.jar") ?: return
            outputs.file("${file.nameWithoutExtension}.jar").outputStream().use { zip.getInputStream(classes).copyTo(it) }
        }
    }
}

val artifactType = Attribute.of("artifactType", String::class.java)
val android = "org.robolectric:android-all:14-robolectric-10818077"

dependencies {
    registerTransform(ClassesOfAar::class) {
        from.attribute(artifactType, "aar")
        to.attribute(artifactType, "jar")
    }
    compileOnly(android)
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
    testImplementation(android)
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("junit:junit:4.13.2")
}

configurations.matching { it.name.endsWith("Classpath") }.configureEach {
    attributes.attribute(artifactType, "jar")
}

kotlin {
    jvmToolchain(21)
    sourceSets {
        main { kotlin.srcDir("../../android_native") }
        test { kotlin.srcDir("src"); resources.srcDir("src") }
    }
}

tasks.test {
    maxHeapSize = "1500m"
    testLogging {
        events("failed", "skipped")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}
