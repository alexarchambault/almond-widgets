// Output widgets

// %demo height=480

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=button.jupyter-button click=button.jupyter-button pause=600 click=button.jupyter-button pause=1600
val button = Button(description = "Run", icon = "play")
val out    = Output()
var n      = 0
button.onClick {
  n += 1
  out.capture {
    println(s"Clicked #$n")
  }
  Html(s"<b>Total: $n</b>").display()(out.outputHandler)
}
VBox(Seq(button, out))
