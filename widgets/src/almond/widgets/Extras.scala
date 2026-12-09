package almond.widgets

import almond.display.Display
import almond.interpreter.api.{DisplayData, OutputHandler}

import java.io.{ByteArrayOutputStream, OutputStream, PrintStream, PrintWriter, StringWriter}
import java.net.URI
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path, Paths}
import java.time.Instant
import java.util.{Arrays, Locale}

import scala.collection.immutable.ListMap
import scala.util.control.NonFatal

// Things added to some of the widgets generated from the ipywidgets model schema

/** Clicks on buttons */
trait ButtonExtras { self: Button =>

  /** Calls `f` each time the button is clicked */
  final def onClick(f: => Unit): Subscription =
    onMessage { (content, _) =>
      if (content.objOpt.flatMap(_.get("event")).contains(ujson.Str("click")))
        f
    }

  /** Simulates a click on the button: calls the callbacks passed to [[onClick]] */
  final def click(): Unit =
    self.handleMessage(
      ujson.Obj(
        "method"  -> ujson.Str("custom"),
        "content" -> ujson.Obj("event" -> ujson.Str("click"))
      ),
      Nil
    )
}

/** Writing to output widgets from the kernel
  *
  * Output widgets display outputs, like the output area of cells: text written to stdout or stderr,
  * rich displays (HTML, images, …), errors. These are added from the kernel, by sending the outputs
  * as part of the widget state. This works from cells, but also from widget callbacks, and from any
  * thread.
  */
trait OutputExtras { self: Output =>

  // whether to clear the outputs before appending the next one, see clearOutput
  // (only accessed in atomically blocks)
  private var clearPending = false

  // atomically, so that outputs appended concurrently by other threads aren't lost
  private def appendOutput(output: ujson.Obj): Unit =
    atomically {
      // outputs() gives us copies, that we can change
      val outputs0 =
        if (clearPending) {
          clearPending = false
          Nil
        }
        else outputs()
      // merging consecutive stream outputs of the same stream, like the Jupyter UIs do
      // (only when both texts are strings, the text of stream outputs can also be an array of
      // lines in outputs set by users)
      val merged = (outputs0.lastOption, output.value.get("output_type")) match {
        case (Some(last: ujson.Obj), Some(ujson.Str("stream")))
            if last.value.get("output_type").contains(ujson.Str("stream")) &&
            last.value.get("name") == output.value.get("name") =>
          (last.value.get("text"), output.value.get("text")) match {
            case (Some(ujson.Str(a)), Some(ujson.Str(b))) =>
              last("text") = ujson.Str(a + b)
              Some(outputs0)
            case _ =>
              None
          }
        case _ =>
          None
      }
      outputs() = merged.getOrElse(outputs0 :+ output)
    }

  // Like with ipywidgets, the text of stream outputs uses "\n" as line separator, even on
  // Windows, where println gives us "\r\n"
  private def appendStream(name: String, text: String): Unit =
    if (text.nonEmpty)
      appendOutput(
        ujson.Obj(
          "output_type" -> ujson.Str("stream"),
          "name"        -> ujson.Str(name),
          "text"        -> ujson.Str(text.replace("\r\n", "\n"))
        )
      )

  /** Appends text to the stdout output of this widget */
  final def appendStdout(text: String): Unit =
    appendStream("stdout", text)

  /** Appends text to the stderr output of this widget */
  final def appendStderr(text: String): Unit =
    appendStream("stderr", text)

  /** Appends a rich display (HTML, image, …) to this widget */
  final def appendDisplayData(data: DisplayData): Unit = {
    def toJson(values: ListMap[String, DisplayData.Value]): ujson.Obj =
      ujson.Obj.from(values.map {
        case (k, DisplayData.Value.String(v)) => k -> (ujson.Str(v): ujson.Value)
        case (k, DisplayData.Value.Json(v))   => k -> ujson.read(v)
      })
    appendOutput(
      ujson.Obj(
        "output_type" -> ujson.Str("display_data"),
        "data"        -> toJson(data.detailedData),
        "metadata"    -> toJson(data.detailedMetadata)
      )
    )
  }

  /** Appends a rich display (HTML, image, widget, …) to this widget */
  final def appendDisplay(display: Display): Unit =
    appendDisplayData(display.displayData())

  /** Appends an exception to this widget, like errors are shown in cell outputs */
  final def appendException(exception: Throwable): Unit = {
    val sw = new StringWriter
    exception.printStackTrace(new PrintWriter(sw))
    appendOutput(
      ujson.Obj(
        "output_type" -> ujson.Str("error"),
        "ename"       -> ujson.Str(exception.getClass.getName),
        "evalue"      -> ujson.Str(Option(exception.getMessage).getOrElse("")),
        "traceback"   -> ujson.Arr.from(sw.toString.linesIterator.map(ujson.Str(_)))
      )
    )
  }

  /** Clears the outputs of this widget
    *
    * @param wait
    *   whether to only clear the outputs when the next output gets appended, so that the current
    *   outputs stay visible until new ones replace them (like `clear_output(wait=True)` in Python)
    */
  final def clearOutput(wait: Boolean = false): Unit =
    atomically {
      clearPending = wait
      if (!wait)
        outputs() = Nil
    }

  /** Clears the outputs of this widget if a call to `clearOutput(wait = true)` is still pending */
  private[widgets] final def clearPendingOutput(): Unit =
    atomically {
      if (clearPending)
        clearOutput()
    }

  /** An [[OutputHandler]] sending what it's given to this widget
    *
    * Pass it explicitly to display things in this widget, like
    * {{{
    *   Html("<b>Hello</b>").display()(out.outputHandler)
    * }}}
    */
  final lazy val outputHandler: OutputHandler =
    new OutputHandler {
      def stdout(s: String): Unit                      = appendStdout(s)
      def stderr(s: String): Unit                      = appendStderr(s)
      def display(displayData: DisplayData): Unit      = appendDisplayData(displayData)
      def clearOutput(waitForNewOutput: Boolean): Unit = self.clearOutput(waitForNewOutput)
      def updateDisplay(displayData: DisplayData): Unit =
        throw new UnsupportedOperationException("Updating displays in output widgets")
      def addPayload(payload: String): Unit = ()
      def canOutput(): Boolean              = true
      def messageIdOpt: Option[String]      = None
    }

  private def printStream(append: String => Unit): PrintStream = {
    val stream = new OutputStream {
      private val buffer = new ByteArrayOutputStream
      def write(b: Int): Unit =
        buffer.synchronized(buffer.write(b))
      override def write(b: Array[Byte], off: Int, len: Int): Unit =
        buffer.synchronized(buffer.write(b, off, len))
      // appending with the lock held, so that text flushed concurrently is appended in order
      private def flush(all: Boolean): Unit =
        buffer.synchronized {
          val bytes = buffer.toByteArray
          // keeping an incomplete UTF-8 sequence at the end for later, when bytes get written
          // directly (when copying streams, say), rather than via the methods of PrintStream
          val len = if (all) bytes.length else OutputExtras.completeUtf8Length(bytes)
          buffer.reset()
          buffer.write(bytes, len, bytes.length - len)
          if (len > 0)
            append(new String(bytes, 0, len, StandardCharsets.UTF_8))
        }
      override def flush(): Unit =
        flush(all = false)
      override def close(): Unit =
        flush(all = true)
    }
    new PrintStream(stream, true, "UTF-8")
  }

  /** Runs `f`, sending what it prints to this widget
    *
    * What `println`, `Console.out` and `Console.err` print in `f` gets sent to this widget. If `f`
    * throws, the exception is shown in this widget, and isn't re-thrown, like `with output_widget:`
    * blocks do in Python.
    *
    * Use [[outputHandler]] to display rich outputs (HTML, images, …) in this widget.
    *
    * Note that this only redirects the current thread. What's printed via `System.out` or
    * `System.err` isn't captured.
    */
  final def capture(f: => Unit): Unit = {
    val out = printStream(appendStdout)
    val err = printStream(appendStderr)
    try
      Console.withOut(out) {
        Console.withErr(err) {
          f
        }
      }
    catch {
      case NonFatal(e) =>
        out.flush()
        err.flush()
        appendException(e)
    }
    finally {
      out.close()
      err.close()
    }
  }
}

private[widgets] object OutputExtras {

  /** The length of `bytes`, minus that of an incomplete UTF-8 sequence at its end, if any */
  def completeUtf8Length(bytes: Array[Byte]): Int = {
    val len = bytes.length
    // the start of the last sequence, skipping continuation bytes (at most 3)
    var start = len - 1
    while (start >= 0 && start >= len - 3 && (bytes(start) & 0xc0) == 0x80)
      start -= 1
    if (start < 0) len
    else {
      val lead = bytes(start) & 0xff
      val sequenceLength =
        if (lead >= 0xf8) 1 // invalid, nothing to wait for
        else if (lead >= 0xf0) 4
        else if (lead >= 0xe0) 3
        else if (lead >= 0xc0) 2
        else 1
      if (len - start < sequenceLength) start else len
    }
  }
}

/** Front-end counterpart of a file uploaded via a [[FileUpload]] widget */
final case class UploadedFile(
  name: String,
  mimeType: String,
  size: Long,
  content: Array[Byte],
  lastModified: Instant
) {
  // comparing contents, rather than the references of arrays
  override def equals(obj: Any): Boolean =
    obj match {
      case other: UploadedFile =>
        name == other.name &&
        mimeType == other.mimeType &&
        size == other.size &&
        Arrays.equals(content, other.content) &&
        lastModified == other.lastModified
      case _ => false
    }
  override def hashCode(): Int =
    (name, mimeType, size, Arrays.hashCode(content), lastModified).##
  override def toString: String =
    s"UploadedFile($name, $mimeType, $size bytes, last modified $lastModified)"
}

object UploadedFile {
  implicit val codec: Codec[UploadedFile] =
    new Codec[UploadedFile] {
      def encode(file: UploadedFile): Encoded =
        Encoded.obj(
          "name"          -> Encoded(ujson.Str(file.name)),
          "type"          -> Encoded(ujson.Str(file.mimeType)),
          "size"          -> Encoded(ujson.Num(file.size.toDouble)),
          "content"       -> Codec.bytes.encode(file.content),
          "last_modified" -> Encoded(ujson.Num(file.lastModified.toEpochMilli.toDouble))
        )
      def decode(value: Encoded): UploadedFile =
        value.json match {
          case obj: ujson.Obj =>
            def field[T](key: String, codec: Codec[T], default: T): T =
              obj.value.get(key) match {
                case None | Some(ujson.Null) => default
                case Some(_)                 => codec.decode(value.field(key))
              }
            UploadedFile(
              field("name", Codec.optionalString, ""),
              field("type", Codec.optionalString, ""),
              field("size", Codec.long, 0L),
              Codec.bytes.decode(value.field("content")),
              Instant.ofEpochMilli(field("last_modified", Codec.long, 0L))
            )
          case json =>
            throw new IllegalArgumentException(s"Expected an uploaded file, got ${json.render()}")
        }
    }
}

/** Helpers to create images, videos, or audio widgets from files or URLs */
trait MediaCompanion[W] {
  protected def fromBytes(value: Array[Byte], format: String)(implicit manager: WidgetManager): W

  /** Reads `path`, guessing the format from its extension
    *
    * The format is the subtype of the MIME type of the file (`png` for `image/png`), that
    * front-ends use to show it.
    */
  def fromFile(path: Path)(implicit manager: WidgetManager): W = {
    val name = Option(path.getFileName).fold("")(_.toString)
    val ext = name.lastIndexOf('.') match {
      case -1  => ""
      case idx => name.substring(idx + 1).toLowerCase(Locale.ROOT)
    }
    val format = ext match {
      case "jpg" | "jpe"         => "jpeg"
      case "tif"                 => "tiff"
      case "svg"                 => "svg+xml"
      case "ico"                 => "x-icon"
      case "mp3"                 => "mpeg"
      case "oga" | "ogv" | "ogg" => "ogg"
      case "m4a" | "m4v"         => "mp4"
      case "mov"                 => "quicktime"
      case other                 => other
    }
    fromBytes(Files.readAllBytes(path), format)
  }

  def fromFile(path: String)(implicit manager: WidgetManager): W =
    fromFile(Paths.get(path))

  /** Has the front-end load the media from `url` */
  def fromUrl(url: String)(implicit manager: WidgetManager): W =
    fromBytes(url.getBytes(StandardCharsets.UTF_8), "url")

  def fromUrl(url: URI)(implicit manager: WidgetManager): W =
    fromUrl(url.toASCIIString)
}

/** A widget whose model isn't known in advance
  *
  * Its state can be read and written via [[field]]. This is used for widgets created by the
  * front-end with an unknown model, and can be used for widgets of third-party libraries.
  */
final class GenericWidget(
  val modelName: String,
  val modelModule: String,
  val modelModuleVersion: String,
  val viewName: Option[String],
  val viewModule: String,
  val viewModuleVersion: String
)(implicit manager: WidgetManager) extends Widget(manager) with Display {

  /** A field of the state of this widget */
  def field[T](name: String)(implicit codec: Codec[T]): StateProp[T] =
    new StateProp(this, name, codec)

  def data(): Map[String, String] =
    Map(DisplayData.ContentType.text -> toString)

  override def displayData(): DisplayData =
    WidgetDisplay.displayData(this)

  override def toString: String =
    s"GenericWidget($modelModule:$modelName, $id)"
}

/** Base class for widgets based on [anywidget](https://anywidget.dev)
  *
  * The [[esm]] JavaScript module renders the widget in the front-end. Add properties synced with
  * the front-end with `prop`, like
  * {{{
  *   class Counter extends AnyWidget(
  *     esm = """
  *       function render({ model, el }) {
  *         let button = document.createElement("button");
  *         const update = () => { button.innerHTML = `count is ${model.get("count")}`; };
  *         button.addEventListener("click", () => {
  *           model.set("count", model.get("count") + 1);
  *           model.save_changes();
  *         });
  *         model.on("change:count", update);
  *         update();
  *         el.appendChild(button);
  *       }
  *       export default { render };
  *     """
  *   ) {
  *     val count = prop("count", 0)
  *   }
  * }}}
  *
  * The `anywidget` Python package needs to be installed alongside Jupyter, for its front-end
  * extension to be available.
  *
  * Like other widgets, these need an implicit [[WidgetManager]] when they're created, that cells
  * provide.
  *
  * @param esm
  *   JavaScript module, as code, or as a URL
  * @param css
  *   CSS to add to the page, if any
  */
abstract class AnyWidget(esm: String, css: String = "")(implicit manager: WidgetManager)
    extends DOMWidget(manager) {
  def modelName          = "AnyModel"
  def modelModule        = "anywidget"
  def modelModuleVersion = AnyWidget.version
  def viewName           = Some("AnyView")
  def viewModule         = "anywidget"
  def viewModuleVersion  = AnyWidget.version

  val layout: StateProp[Layout] = prop("layout", Layout()(this.manager))(Codec.widget[Layout])

  /** The JavaScript module of this widget, that can be changed to update its views */
  val esmProp: StateProp[String] = prop("_esm", esm)

  locally {
    if (css.nonEmpty)
      prop("_css", css)
    prop("_anywidget_id", getClass.getName)
  }
}

object AnyWidget {

  /** The version range of the anywidget front-end extension we accept
    *
    * The protocol between anywidget modules and their front-end extension has been stable since
    * anywidget 0.9, so we accept any version.
    */
  def version = "*"
}

private[widgets] object WidgetDisplay {
  def displayData(widget: Widget): DisplayData = {
    widget.open()
    val viewData = ujson.Obj(
      "version_major" -> ujson.Num(2),
      "version_minor" -> ujson.Num(0),
      "model_id"      -> ujson.Str(widget.id)
    )
    DisplayData()
      .add(DisplayData.ContentType.text, widget.toString)
      .addStringifiedJson(Widget.viewMimeType, viewData.render())
  }
}
