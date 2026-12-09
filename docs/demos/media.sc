// Media and file uploads

// %demo height=365

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=.widget-upload upload=.widget-upload:data.csv pause=1800
val upload = FileUpload(accept = ".csv", multiple = true)
val out    = Output()
upload.value.observe { files =>
  out.capture {
    for (f <- files)
      println(s"${f.name}: ${f.size} bytes")
  }
}
VBox(Seq(upload, out))
