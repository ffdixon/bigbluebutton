package org.bigbluebutton.presentation.imp

import java.io.File
import java.nio.file.{ Files, Path }
import java.util.ArrayList

import scala.jdk.CollectionConverters._

import org.bigbluebutton.api.util.UnitSpec
import org.bigbluebutton.api2.MsgBuilder
import org.bigbluebutton.presentation.UploadedPresentation

class PageLinksExtractorTest extends UnitSpec {
  private val header = "Page  Type          URL\n"
  private def line(url: String): String = s"   1  Annotation    $url\n"
  private def parse(output: String, cut: Boolean = false): List[String] =
    PageLinksExtractor.parse(output, cut).asScala.toList

  // Stands in for pdfinfo, and saves its arguments
  private def fakePdfinfo(dir: Path, script: String): String = {
    val file = dir.resolve("pdfinfo").toFile
    Files.writeString(file.toPath, s"#!/bin/bash\nprintf '%s\\n' \"$$@\" > '$dir/args'\n$script\n")
    file.setExecutable(true)
    file.getAbsolutePath
  }

  private class Fixture(script: String, enabled: Boolean = true, fileType: String = "pdf") {
    val dir: Path = Files.createTempDirectory("page links")
    val pdf: File = dir.resolve("deck.pdf").toFile
    Files.write(pdf.toPath, Array[Byte](1))
    val pres = new UploadedPresentation("pod", "meeting", "pres", "tmp", "deck.pdf", "http://base", false,
      "authz", false, new ArrayList[String](), false)
    pres.setUploadedFile(pdf)
    pres.setFileType(fileType)
    pres.mintPageIds(7)
    val extractor = new PageLinksExtractor
    extractor.setEnabled(enabled)
    extractor.setExecTimeoutInMs(1000)
    extractor.setPdfinfo(fakePdfinfo(dir, script))

    def linksJson(page: Int): String =
      MsgBuilder.generatePresentationPage("c", "r", "p", "/p", dir.toString, pres.pageId(page), page).linksJson
  }

  it should "keep web addresses only" in {
    val output = header + line("https://a.example/?q=a b#c") + line("mailto:a@b.example") + line("javascript:alert(1)") +
      line("file:///etc/passwd") + line("HTTP://b.example/") + line("ftp://c.example/")
    assert(parse(output) == List("https://a.example/?q=a b#c", "HTTP://b.example/"))
  }

  it should "skip addresses with control characters" in {
    assert(parse(header + line("https://a.example/\u0000x") + line("https://a.example/\u001b[0m") + line("https://b.example/")) ==
      List("https://b.example/"))
  }

  it should "limit the number of links" in {
    assert(parse(header + (1 to 600).map(n => line(s"https://a.example/$n")).mkString).size == 500)
  }

  it should "drop the last line of an output that was cut" in {
    val output = header + line("https://a.example/") + "   1  Annotation    https://b.exam"
    assert(parse(output, cut = true) == List("https://a.example/"))
    assert(parse("https://b.exam", cut = true).isEmpty)
  }

  it should "pass the links of the requested page on to its message" in {
    val f = new Fixture("printf 'Page  Type          URL\\n   7  Annotation    https://a.example/?x=1&y=2#z\\n'")
    f.extractor.createLinksFile(f.pres, 7)
    assert(f.linksJson(7) == """["https://a.example/?x=1&y=2#z"]""")
    assert(f.linksJson(1) == "")
    // One argument per line: the path has a space, and must still be one argument
    assert(Files.readAllLines(f.dir.resolve("args")).asScala.toList == List("-url", "-f", "7", "-l", "7", f.pdf.getAbsolutePath))
  }

  it should "stop reading an endless output" in {
    val f = new Fixture("yes '   1  Annotation    https://a.example/0123456789'")
    assert(f.extractor.extract(f.pdf, 1).size == 500)
  }

  it should "give up on a slow or failing pdfinfo and leave the page without links" in {
    List("exec sleep 30", "exec >&-; exec sleep 30", "echo '   1  Annotation    https://a.example/'; exit 1").foreach { script =>
      val f = new Fixture(script)
      val start = System.nanoTime()
      f.extractor.createLinksFile(f.pres, 1)
      assert((System.nanoTime() - start) / 1000000 < 4000, script)
      assert(f.linksJson(1) == "", script)
    }
    val missing = new Fixture("")
    missing.extractor.setPdfinfo("/nonexistent/pdfinfo")
    missing.extractor.createLinksFile(missing.pres, 1)
    assert(missing.linksJson(1) == "")
  }

  it should "do nothing when it is off or the file is not a PDF" in {
    List(new Fixture("exit 0", enabled = false), new Fixture("exit 0", fileType = "png")).foreach { f =>
      f.extractor.createLinksFile(f.pres, 1)
      assert(!f.dir.resolve("args").toFile.exists && !f.dir.resolve("links").toFile.exists)
    }
  }
}
