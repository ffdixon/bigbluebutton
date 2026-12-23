package org.bigbluebutton.presentation.imp;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.bigbluebutton.presentation.SupportedFileTypes;
import org.bigbluebutton.presentation.UploadedPresentation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;

/**
 * Saves the web addresses of a page's links as a JSON array, in links/slide-<pageId>.json next to
 * the uploaded presentation. The addresses are only passed on: they are never opened or decoded here.
 * The PDF is untrusted, so time, output and number of links are all limited, and any failure only
 * means that the page has no links.
 */
public class PageLinksExtractor {
  private static final Logger log = LoggerFactory.getLogger(PageLinksExtractor.class);

  static final int MAX_OUTPUT_BYTES = 512 * 1024;
  static final int MAX_LINKS = 500;

  // "   1  Annotation    https://example.com/"
  private static final Pattern LINK_LINE =
      Pattern.compile("^\\s*\\d+\\s+\\S+\\s+(https?://.+)$", Pattern.CASE_INSENSITIVE);
  private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();

  private boolean enabled = false;
  private long execTimeoutInMs = 5000;
  private String pdfinfo = "pdfinfo";

  public void createLinksFile(UploadedPresentation pres, int page) {
    if (!enabled || !SupportedFileTypes.isPdfFile(pres.getFileType())) return;

    try {
      // Read from the uploaded file and not from the page's own file: this works for any page
      // number whether or not the PDF was split into one file per page.
      List<String> links = extract(pres.getUploadedFile(), page);
      if (links.isEmpty()) return;

      File file = PageArtifacts.Type.LINKS.file(pres.getUploadedFile().getParentFile(), pres.pageId(page));
      Files.createDirectories(file.getParentFile().toPath());
      Files.write(file.toPath(), GSON.toJson(links).getBytes(StandardCharsets.UTF_8));
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    } catch (Exception e) {
      log.warn("Could not extract the links of page {} of presentation [{}]: {}", page, pres.getId(), e.toString());
    }
  }

  List<String> extract(File pdf, int page) throws Exception {
    String pageNumber = String.valueOf(page);
    ProcessBuilder builder = new ProcessBuilder(
        Arrays.asList(pdfinfo, "-url", "-f", pageNumber, "-l", pageNumber, pdf.getAbsolutePath()));
    builder.redirectError(ProcessBuilder.Redirect.DISCARD);

    long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(execTimeoutInMs);
    Process process = builder.start();
    try {
      // One byte over the limit tells a cut output from one that just fits
      FutureTask<byte[]> output = new FutureTask<>(() -> readUpTo(process.getInputStream(), MAX_OUTPUT_BYTES + 1));
      Thread reader = new Thread(output, "page-links-reader");
      reader.setDaemon(true);
      reader.start();

      byte[] bytes = output.get(deadline - System.nanoTime(), TimeUnit.NANOSECONDS);
      boolean cut = bytes.length > MAX_OUTPUT_BYTES;
      if (!cut) {
        if (!process.waitFor(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) {
          throw new IOException("pdfinfo timed out");
        }
        if (process.exitValue() != 0) {
          throw new IOException("pdfinfo exited with " + process.exitValue());
        }
      }
      return parse(new String(bytes, StandardCharsets.UTF_8), cut);
    } finally {
      process.destroyForcibly();
    }
  }

  private static byte[] readUpTo(InputStream in, int limit) throws IOException {
    return in.readNBytes(limit);
  }

  static List<String> parse(String output, boolean cut) {
    // The last line of a cut output may be only part of an address
    String complete = cut ? output.substring(0, output.lastIndexOf('\n') + 1) : output;
    List<String> links = new ArrayList<>();
    for (String line : complete.split("\n")) {
      if (links.size() >= MAX_LINKS) break;
      // PostgreSQL rejects a NUL in jsonb, and no valid address has a control character
      if (line.chars().anyMatch(Character::isISOControl)) continue;
      Matcher matcher = LINK_LINE.matcher(line);
      if (matcher.matches()) links.add(matcher.group(1).trim());
    }
    return links;
  }

  public void setEnabled(boolean enabled) {
    this.enabled = enabled;
  }

  public void setExecTimeoutInMs(long execTimeoutInMs) {
    this.execTimeoutInMs = execTimeoutInMs;
  }

  void setPdfinfo(String pdfinfo) {
    this.pdfinfo = pdfinfo;
  }
}
