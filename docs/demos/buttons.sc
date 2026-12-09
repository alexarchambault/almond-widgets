// Buttons and onClick callbacks

// %demo height=395

// %% setup
//> using dep sh.almond::widgets:0.1.0
import almond.widgets._

// %% wait=button.mod-success click=button.mod-success pause=450 click=button.mod-success pause=450 click=button.mod-success pause=1600
var clicks = 0
val label  = Label(value = "Clicks: 0")
val button = Button(
  description = "Click me",
  buttonStyle = "success",
  icon = "check"
)
button.onClick {
  clicks += 1
  label.value() = s"Clicks: $clicks"
}
HBox(Seq(button, label))
